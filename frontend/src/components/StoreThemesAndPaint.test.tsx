/**
 * The Wardrobe's Themes tab and Paint Studio, and which REVA shows what:
 * previews only on the Wardrobe's REVA, bought items on every REVA.
 */

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RobotPane } from "@/components/layout/RobotPane";
import { RevaSessionProvider } from "@/components/RevaSession";
import { StorePanel } from "@/components/StorePanel";
import * as api from "@/lib/api";
import { render } from "@/test/render";
import { storeState, THEMED_CATALOG } from "@/test/store";
import type { ProactiveResponse, StoreItem, StorePaintResponse, StoreStateResponse } from "@/types/reva";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    getStoreCatalog: vi.fn(),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(),
    buyStoreItem: vi.fn(),
    equipStoreItem: vi.fn(),
    unequipStoreSlot: vi.fn(),
    paintReva: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
/** The sidebar REVA stands for every REVA outside the Wardrobe. */
const otherReva = () => document.querySelector<HTMLElement>("[data-testid=reva-robot]")!;
const wardrobeReva = () => document.querySelector<HTMLElement>("[data-testid=wardrobe-reva]")!;
const cards = () =>
  [...document.querySelectorAll<HTMLElement>("[data-testid^=store-item-]")].map((el) =>
    el.dataset.testid!.replace("store-item-", ""),
  );
const item = (id: string) => THEMED_CATALOG.items.find((candidate) => candidate.id === id)!;

async function renderStore(state: StoreStateResponse) {
  vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  vi.mocked(api.getStoreCatalog).mockResolvedValue(THEMED_CATALOG);
  vi.mocked(api.getStoreState).mockResolvedValue(state);
  render(
    <RevaSessionProvider>
      <RobotPane />
      <StorePanel />
    </RevaSessionProvider>,
  );
  await act(async () => {});
}

const painted = (hex: string, state: StoreStateResponse): StorePaintResponse => ({
  ...state,
  custom_color_hex: hex,
  equipped_items: { ...state.equipped_items, color: "color_custom" },
  replaced_item_id: null,
});

describe("Themes", () => {
  it("lists a theme's pieces and tries the whole set on, only on the Wardrobe's REVA", async () => {
    await renderStore(storeState({ coins: 100, owned: ["helm_cricket"], equipped: { head: "helm_cricket" } }));
    await click(byTestId("store-filter-themes"));

    // The first theme is picked, with its pieces across slots.
    expect(byTestId("store-theme-cricket")!.getAttribute("aria-pressed")).toBe("true");
    expect(cards()).toEqual(["helm_cricket", "body_cricket_whites", "hand_cricket_bat"]);
    expect(byTestId("store-theme-card")!.textContent).toContain("Padded up and ready to bat.");
    // The helmet is owned, so the rest costs 150 + 80.
    expect(byTestId("store-theme-summary")!.textContent).toBe(
      "3 pieces · 230 coins for the 2 you don't own · need 130 more coins",
    );

    await click(byTestId("store-theme-try"));
    expect(wardrobeReva().dataset.wearing).toBe("body:cricket_whites hand:cricket_bat head:cricket");
    // Every other REVA keeps wearing only what is bought.
    expect(otherReva().dataset.wearing).toBe("head:cricket");
    expect(byTestId("store-preview-banner")!.textContent).toContain("Cricket Whites and Cricket Bat");

    // Another theme shows its own pieces.
    await click(byTestId("store-theme-wizard"));
    expect(cards()).toEqual(["hand_magic_wand"]);
  });

  it("says when the whole set is owned and worn", async () => {
    const pieces = ["helm_cricket", "body_cricket_whites", "hand_cricket_bat"];
    await renderStore(
      storeState({
        coins: 0,
        owned: pieces,
        equipped: { head: "helm_cricket", body: "body_cricket_whites", hand: "hand_cricket_bat" },
      }),
    );
    await click(byTestId("store-filter-themes"));
    expect(byTestId("store-theme-summary")!.textContent).toBe("3 pieces · you own the whole set");
    expect(byTestId("store-theme-try")).toBeNull();
    expect(otherReva().dataset.wearing).toBe("body:cricket_whites hand:cricket_bat head:cricket");
  });
});

describe("Paint Studio", () => {
  it("tries any colour for free on the Wardrobe's REVA only", async () => {
    await renderStore(storeState({ coins: 50 }));
    await click(byTestId("store-filter-colors"));
    // The studio has its own block, not a row.
    expect(byTestId("paint-studio")).not.toBeNull();
    expect(cards()).not.toContain("color_custom");
    // Too few coins to unlock, but trying is free.
    expect((byTestId("paint-unlock") as HTMLButtonElement).disabled).toBe(true);
    expect(byTestId("paint-unlock")!.textContent).toBe("Need 70 more coins");

    await click(byTestId("paint-swatch-teal"));
    expect(byTestId("paint-swatch-teal")!.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("paint-current")!.textContent).toBe("#14B8A6");
    expect(wardrobeReva().dataset.paint).toBe("#14B8A6");
    expect(otherReva().dataset.paint).toBeUndefined();

    // Any colour from the picker.
    const picker = byTestId("paint-custom") as HTMLInputElement;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(picker, "#ab12cd");
      picker.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(byTestId("paint-current")!.textContent).toBe("#AB12CD");
    expect(wardrobeReva().dataset.paint).toBe("#AB12CD");
    expect(api.paintReva).not.toHaveBeenCalled();
    expect(api.buyStoreItem).not.toHaveBeenCalled();
  });

  it("unlocking buys the studio and paints the colour being tried on", async () => {
    const before = storeState({ coins: 200 });
    await renderStore(before);
    await click(byTestId("store-filter-colors"));
    await click(byTestId("paint-swatch-cherry"));

    const owned = storeState({ coins: 80, owned: ["color_custom"], equipped: { color: "color_custom" } });
    vi.mocked(api.buyStoreItem).mockResolvedValueOnce({
      ...owned,
      purchased_item: item("color_custom") as StoreItem,
      replaced_item_id: null,
      reaction: null,
    });
    vi.mocked(api.paintReva).mockResolvedValueOnce(painted("#DC2626", owned));

    await click(byTestId("paint-unlock"));
    expect(byTestId("store-confirm")!.textContent).toContain("Buy Paint Studio for 120 coins?");
    await click(byTestId("store-confirm-buy"));

    expect(vi.mocked(api.buyStoreItem).mock.calls[0][0].item_id).toBe("color_custom");
    expect(api.paintReva).toHaveBeenCalledWith({ session_id: "student_default", color_hex: "#DC2626" });
    // Bought and worn: every REVA is painted now.
    expect(otherReva().dataset.paint).toBe("#DC2626");
    expect(otherReva().dataset.wearing).toBe("color:custom");
    expect(byTestId("store-notice")!.textContent).toContain("Bought Paint Studio!");
  });

  it("once owned, paints any colour for free", async () => {
    const state = storeState({
      coins: 10,
      owned: ["color_custom"],
      equipped: { color: "color_custom" },
      customColor: "#2350FF",
    });
    await renderStore(state);
    await click(byTestId("store-filter-colors"));
    expect(byTestId("paint-current")!.textContent).toBe("#2350FF");
    expect(byTestId("paint-apply")).toBeNull();
    expect(byTestId("paint-studio")!.textContent).toContain("REVA is wearing this colour");
    expect(otherReva().dataset.paint).toBe("#2350FF");

    await click(byTestId("paint-swatch-lime"));
    // Still only a preview elsewhere.
    expect(otherReva().dataset.paint).toBe("#2350FF");
    vi.mocked(api.paintReva).mockResolvedValueOnce(painted("#84CC16", state));
    await click(byTestId("paint-apply"));

    expect(api.paintReva).toHaveBeenCalledWith({ session_id: "student_default", color_hex: "#84CC16" });
    expect(otherReva().dataset.paint).toBe("#84CC16");
    expect(wardrobeReva().dataset.paint).toBe("#84CC16");
    expect(byTestId("store-preview-banner")).toBeNull();
    expect(byTestId("store-notice")!.textContent).toContain("REVA is painted in your colour");
  });
});
