import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { normalizeEquipped, resolveDisplayedWearables, useStore, type StoreValue } from "@/lib/useStore";
import { render } from "@/test/render";
import { CATALOG, itemFixture, storeState } from "@/test/store";
import type { StoreBuyResponse, StoreStateResponse } from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(),
    getStoreState: vi.fn(),
    buyStoreItem: vi.fn(),
    equipStoreItem: vi.fn(),
    unequipStoreSlot: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

/** Renders the hook and exposes its latest value. */
async function renderStore(state: StoreStateResponse | Promise<StoreStateResponse> = storeState({ coins: 200 })) {
  vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
  vi.mocked(api.getStoreState).mockImplementation(() => Promise.resolve(state));
  const latest: { current: StoreValue | null } = { current: null };
  function Probe() {
    latest.current = useStore("student_default");
    return null;
  }
  const view = render(<Probe />);
  await act(async () => {});
  return { store: () => latest.current!, view };
}

const bought = (state: StoreStateResponse, itemId: string): StoreBuyResponse => ({
  ...state,
  purchased_item: itemFixture(itemId),
  replaced_item_id: null,
  reaction: null,
});

describe("useStore", () => {
  it("loads the catalog and the saved wallet on mount", async () => {
    const { store } = await renderStore(
      storeState({ coins: 140, owned: ["helm_star"], equipped: { head: "helm_star" } }),
    );
    expect(store().status).toBe("ready");
    expect(store().catalog).toHaveLength(11);
    expect(store().coins).toBe(140);
    expect(store().ownedItems).toEqual(["helm_star"]);
    expect(store().equippedItems.head).toBe("helm_star");
    expect(store().displayedWearables.head?.asset_key).toBe("star_helmet");
    expect(api.getStoreState).toHaveBeenCalledWith("student_default", expect.any(AbortSignal));
  });

  it("goes offline when the backend is down, and recovers on refresh", async () => {
    vi.mocked(api.getStoreCatalog).mockRejectedValue(new ApiError("down", 0));
    vi.mocked(api.getStoreState).mockRejectedValue(new ApiError("down", 0));
    const latest: { current: StoreValue | null } = { current: null };
    function Probe() {
      latest.current = useStore("student_default");
      return null;
    }
    render(<Probe />);
    await act(async () => {});
    expect(latest.current!.status).toBe("offline");
    expect(latest.current!.displayedWearables).toEqual({});

    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 60 }));
    await act(() => latest.current!.refreshStoreState());
    expect(latest.current!.status).toBe("ready");
    expect(latest.current!.coins).toBe(60);
  });

  it("keeps the last good wallet when a later refresh fails", async () => {
    const { store } = await renderStore(storeState({ coins: 90 }));
    vi.mocked(api.getStoreState).mockRejectedValue(new ApiError("down", 0));
    await act(() => store().refreshStoreState());
    expect(store().status).toBe("ready");
    expect(store().coins).toBe(90);
  });

  it("previews several slots at once without calling the backend", async () => {
    const { store } = await renderStore(storeState({ coins: 0, owned: ["face_star_visor"], equipped: { face: "face_star_visor" } }));
    act(() => store().previewItem("helm_star"));
    act(() => store().previewItem("face_focus_glasses"));
    act(() => store().previewItem("not_an_item"));
    expect(store().previewing).toBe(true);
    expect(store().previewItems).toEqual({ head: "helm_star", face: "face_focus_glasses" });
    // The preview sits on top of what is worn...
    expect(store().displayedWearables.face?.id).toBe("face_focus_glasses");
    // ...without changing what is owned or worn.
    expect(store().equippedItems.face).toBe("face_star_visor");
    expect(store().coins).toBe(0);

    // A second item in the same slot replaces the first; clicking again takes it off.
    act(() => store().previewItem("helm_scholar_beanie"));
    expect(store().previewItems.head).toBe("helm_scholar_beanie");
    act(() => store().previewItem("helm_scholar_beanie"));
    expect(store().previewItems.head).toBeUndefined();

    act(() => store().clearPreview());
    expect(store().previewing).toBe(false);
    expect(store().displayedWearables.face?.id).toBe("face_star_visor");
    expect(api.buyStoreItem).not.toHaveBeenCalled();
    expect(api.equipStoreItem).not.toHaveBeenCalled();
  });

  it("buys an item, applies the returned wallet and stops previewing it", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    act(() => store().previewItem("helm_star"));
    act(() => store().previewItem("face_focus_glasses"));
    const after = storeState({ coins: 80, owned: ["helm_star"], equipped: { head: "helm_star" } });
    vi.mocked(api.buyStoreItem).mockResolvedValue(bought(after, "helm_star"));

    await act(async () => {
      await store().buyItem("helm_star");
    });

    expect(api.buyStoreItem).toHaveBeenCalledWith({ session_id: "student_default", item_id: "helm_star" });
    expect(store().coins).toBe(80);
    expect(store().equippedItems.head).toBe("helm_star");
    expect(store().previewItems).toEqual({ face: "face_focus_glasses" });
    expect(store().pending).toBeNull();
  });

  it("sends one purchase for a double click", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    let finish!: (value: StoreBuyResponse) => void;
    vi.mocked(api.buyStoreItem).mockReturnValue(new Promise((resolve) => (finish = resolve)));

    let first!: Promise<StoreBuyResponse | null>;
    let second!: Promise<StoreBuyResponse | null>;
    act(() => {
      first = store().buyItem("helm_star");
      second = store().buyItem("helm_star");
    });
    expect(store().pending).toEqual({ kind: "buy", target: "helm_star" });
    await expect(second).resolves.toBeNull();

    await act(async () => {
      finish(bought(storeState({ coins: 80, owned: ["helm_star"], equipped: { head: "helm_star" } }), "helm_star"));
      await first;
    });
    expect(api.buyStoreItem).toHaveBeenCalledTimes(1);
    expect(store().coins).toBe(80);
  });

  it("reloads the wallet when the server says the item is already owned", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    vi.mocked(api.buyStoreItem).mockRejectedValue(new ApiError("Already owned.", 409));
    vi.mocked(api.getStoreState).mockResolvedValue(
      storeState({ coins: 80, owned: ["helm_star"], equipped: { head: "helm_star" } }),
    );

    await act(async () => {
      await expect(store().buyItem("helm_star")).rejects.toMatchObject({ status: 409 });
    });
    expect(store().ownedItems).toEqual(["helm_star"]);
    expect(store().coins).toBe(80);
  });

  it("reloads the wallet when the server says there are too few coins", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    vi.mocked(api.buyStoreItem).mockRejectedValue(new ApiError("Not enough coins.", 400));
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 10 }));
    await act(async () => {
      await expect(store().buyItem("helm_star")).rejects.toMatchObject({ status: 400 });
    });
    expect(store().coins).toBe(10);
  });

  it("ignores a slow refresh that returns after a newer purchase", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    let finishRefresh!: (value: StoreStateResponse) => void;
    vi.mocked(api.getStoreState).mockReturnValue(new Promise((resolve) => (finishRefresh = resolve)));
    let refresh!: Promise<void>;
    act(() => {
      refresh = store().refreshStoreState();
    });
    vi.mocked(api.buyStoreItem).mockResolvedValue(
      bought(storeState({ coins: 80, owned: ["helm_star"], equipped: { head: "helm_star" } }), "helm_star"),
    );
    await act(async () => {
      await store().buyItem("helm_star");
    });
    await act(async () => {
      finishRefresh(storeState({ coins: 200 }));
      await refresh;
    });
    expect(store().coins).toBe(80);
    expect(store().ownedItems).toEqual(["helm_star"]);
  });

  it("holds a refresh asked for during a purchase until the purchase lands", async () => {
    const { store } = await renderStore(storeState({ coins: 200 }));
    const callsBefore = vi.mocked(api.getStoreState).mock.calls.length;
    let finishBuy!: (value: StoreBuyResponse) => void;
    vi.mocked(api.buyStoreItem).mockReturnValue(new Promise((resolve) => (finishBuy = resolve)));
    let purchase!: Promise<unknown>;
    act(() => {
      purchase = store().buyItem("helm_star");
    });
    // Read before the purchase is written: the old balance.
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 200 }));
    await act(() => store().refreshStoreState());
    expect(api.getStoreState).toHaveBeenCalledTimes(callsBefore);

    const after = storeState({ coins: 80, owned: ["helm_star"], equipped: { head: "helm_star" } });
    vi.mocked(api.getStoreState).mockResolvedValue(after);
    await act(async () => {
      finishBuy(bought(after, "helm_star"));
      await purchase;
    });
    await act(async () => {});
    expect(api.getStoreState).toHaveBeenCalledTimes(callsBefore + 1);
    expect(store().coins).toBe(80);
    expect(store().ownedItems).toEqual(["helm_star"]);
  });

  it("still runs a held refresh when the action fails", async () => {
    const { store } = await renderStore(storeState({ coins: 0 }));
    const callsBefore = vi.mocked(api.getStoreState).mock.calls.length;
    let failEquip!: (error: unknown) => void;
    vi.mocked(api.equipStoreItem).mockReturnValue(new Promise((_, reject) => (failEquip = reject)));
    let wearing!: Promise<unknown>;
    act(() => {
      wearing = store().equipItem("helm_star").catch(() => null);
    });
    await act(() => store().refreshStoreState());
    expect(api.getStoreState).toHaveBeenCalledTimes(callsBefore);

    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 45 }));
    await act(async () => {
      failEquip(new ApiError("down", 0));
      await wearing;
    });
    await act(async () => {});
    expect(api.getStoreState).toHaveBeenCalledTimes(callsBefore + 1);
    expect(store().coins).toBe(45);
    expect(store().pending).toBeNull();
  });

  it("wears and removes owned items", async () => {
    const { store } = await renderStore(storeState({ coins: 0, owned: ["helm_star"] }));
    vi.mocked(api.equipStoreItem).mockResolvedValue({
      ...storeState({ owned: ["helm_star"], equipped: { head: "helm_star" } }),
      equipped_item_id: "helm_star",
      replaced_item_id: null,
      reaction: null,
    });
    await act(async () => {
      await store().equipItem("helm_star");
    });
    expect(store().equippedItems.head).toBe("helm_star");

    vi.mocked(api.unequipStoreSlot).mockResolvedValue({
      ...storeState({ owned: ["helm_star"] }),
      slot: "head",
      unequipped_item_id: "helm_star",
    });
    await act(async () => {
      await store().unequipSlot("head");
    });
    expect(api.unequipStoreSlot).toHaveBeenCalledWith({ session_id: "student_default", slot: "head" });
    expect(store().equippedItems.head).toBeNull();
    expect(store().ownedItems).toEqual(["helm_star"]);
  });

  it("releases the action lock after a failed request", async () => {
    const { store } = await renderStore(storeState({ coins: 0 }));
    vi.mocked(api.equipStoreItem).mockRejectedValueOnce(new ApiError("Not owned.", 403));
    await act(async () => {
      await expect(store().equipItem("helm_star")).rejects.toMatchObject({ status: 403 });
    });
    expect(store().pending).toBeNull();
    vi.mocked(api.equipStoreItem).mockRejectedValueOnce(new ApiError("Not owned.", 403));
    await act(async () => {
      await expect(store().equipItem("helm_star")).rejects.toMatchObject({ status: 403 });
    });
    expect(api.equipStoreItem).toHaveBeenCalledTimes(2);
  });
});

describe("store helpers", () => {
  it("normalizeEquipped fills every slot and drops junk", () => {
    expect(normalizeEquipped({ head: "helm_star", face: "" })).toEqual({
      world: null,
      back: null,
      body: null,
      hand: null,
      color: null,
      face: null,
      head: "helm_star",
    });
    expect(normalizeEquipped(undefined).head).toBeNull();
  });

  it("resolveDisplayedWearables skips unknown items and items in the wrong slot", () => {
    const byId = (id: string) => CATALOG.items.find((item) => item.id === id);
    const shown = resolveDisplayedWearables(
      normalizeEquipped({ head: "retired_hat", face: "helm_star", body: "body_galaxy_suit" }),
      {},
      byId,
    );
    expect(Object.keys(shown)).toEqual(["body"]);
  });
});
