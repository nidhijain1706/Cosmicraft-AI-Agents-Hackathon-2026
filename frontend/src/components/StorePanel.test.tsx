import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionRebot } from "@/test/SessionRebot";
import { RebotSessionProvider } from "@/components/RebotSession";
import { describeStoreError, isActingOn, studyMinutesFor, StorePanel } from "@/components/StorePanel";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { render } from "@/test/render";
import { CATALOG, itemFixture, storeState } from "@/test/store";
import type {
  BehaviorJSON,
  ProactiveResponse,
  ReactionPayload,
  StoreBuyResponse,
  StoreStateResponse,
} from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    getStoreCatalog: vi.fn(),
    // The provider also loads the daily streak on mount.
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(),
    buyStoreItem: vi.fn(),
    equipStoreItem: vi.fn(),
    unequipStoreSlot: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const card = (itemId: string) => byTestId(`store-item-${itemId}`)!;
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
/** The REBOT outside the Wardrobe (the sidebar): only what is bought and worn. */
const robot = () => document.querySelector("[data-testid=rebot-robot]") as SVGSVGElement;
/** The Wardrobe's big REBOT: worn items plus whatever is being tried on. */
const wardrobeRebot = () => document.querySelector("[data-testid=wardrobe-rebot]") as SVGSVGElement;
const visibleCards = () =>
  [...document.querySelectorAll<HTMLElement>("[data-testid^=store-item-]")].map((el) =>
    el.dataset.testid!.replace("store-item-", ""),
  );

async function renderStore(state: StoreStateResponse = storeState({ coins: 100 })) {
  vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
  vi.mocked(api.getStoreState).mockResolvedValue(state);
  const view = render(
    <RebotSessionProvider>
      <SessionRebot />
      <StorePanel />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return view;
}

const reaction = (dialogue: string): ReactionPayload => {
  const behavior: BehaviorJSON = {
    behavior_id: "beh_store_buy_test",
    name: "store_buy",
    version: "1.0",
    trigger: { type: "proactive_memory", condition: "store_purchase" },
    mood_tag: "excited",
    dialogue,
    keyframes: [{ eyes: "wink", tilt_deg: 0, color: "#F472B6", sound: "none", duration_ms: 800 }],
  };
  return { dialogue, validation_status: "passed", behavior };
};

function boughtResponse(
  itemId: string,
  state: StoreStateResponse,
  itemReaction: ReactionPayload | null = null,
): StoreBuyResponse {
  return { ...state, purchased_item: itemFixture(itemId), replaced_item_id: null, reaction: itemReaction };
}

describe("StorePanel", () => {
  it("shows the coin balance and the four card states", async () => {
    await renderStore(
      storeState({
        coins: 100,
        owned: ["helm_scholar_beanie", "face_star_visor"],
        equipped: { head: "helm_scholar_beanie" },
      }),
    );

    expect(byTestId("store-coins")!.textContent).toContain("100 coins");
    expect(visibleCards()).toHaveLength(11);
    expect(card("helm_scholar_beanie").dataset.state).toBe("worn");
    expect(card("face_star_visor").dataset.state).toBe("owned");
    expect(card("face_focus_glasses").dataset.state).toBe("affordable");
    expect(card("helm_star").dataset.state).toBe("expensive");

    expect(byTestId("store-remove-helm_scholar_beanie")).not.toBeNull();
    expect(byTestId("store-wear-face_star_visor")).not.toBeNull();
    expect(byTestId("store-buy-face_focus_glasses")!.hasAttribute("disabled")).toBe(false);

    const tooExpensive = byTestId("store-buy-helm_star") as HTMLButtonElement;
    expect(tooExpensive.disabled).toBe(true);
    expect(tooExpensive.textContent).toBe("Need 20 more coins");
    expect(byTestId("store-nudge-helm_star")!.textContent).toContain("Study 25 minutes");
    // Owned items can't be previewed or bought again.
    expect(byTestId("store-preview-face_star_visor")).toBeNull();
    // The worn item is on the robot in the left pane.
    expect(robot().dataset.wearing).toBe("head:scholar_beanie");
  });

  it("shows each item on a small REBOT in its row", async () => {
    await renderStore();
    const rows = document.querySelectorAll("[data-testid^=store-item-]");
    const thumbs = document.querySelectorAll("[data-testid=store-thumb]");
    expect(thumbs.length).toBe(rows.length);
    expect(rows.length).toBeGreaterThan(0);
    const first = rows[0].querySelector("[data-testid=store-thumb]")!;
    expect(first.getAttribute("aria-label")).toMatch(/ on REBOT$/);
  });

  it("lays rows out by the list's width, so names aren't squeezed beside the preview", async () => {
    // A window-width rule (sm:) put the buttons beside the name whenever the window
    // was 640px+, even though the list beside REBOT is ~450-550px on a Windows laptop
    // at 125-150% scaling: names shrank to one letter. happy-dom can't measure
    // container queries, so this pins the rules; the browser check is in the PR.
    await renderStore(storeState({ coins: 5 }));
    expect(byTestId("store-list")!.className).toContain("@container");
    const row = card("helm_star");
    expect(row.className).toContain("@3xl:grid-cols-");
    expect(row.className).not.toMatch(/(^|\s)sm:/);
    const name = row.querySelector("[data-testid=store-name]")!;
    expect(name.className).not.toContain("truncate");
    expect(name.textContent).toBe("Star Helmet");
    // In the stacked layout the whole description shows; side by side, two lines.
    expect(row.querySelector("[data-testid=store-description]")!.className).toMatch(/^(?!.*(^|\s)line-clamp-\d).*@3xl:line-clamp-2/);
  });

  it("shows the big REBOT in a white card with a Mint border", async () => {
    await renderStore();
    const stage = document.querySelector<HTMLElement>("[data-testid=wardrobe-stage]")!;
    const classes = stage.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["border-[3px]", "border-tb-mint", "bg-white"]));
    expect(classes).not.toContain("bg-tb-mint");
    expect(stage.querySelector("[data-testid=wardrobe-rebot]")).not.toBeNull();
  });

  it("filters by category", async () => {
    await renderStore();
    await click(byTestId("store-filter-helmets"));
    expect(visibleCards()).toEqual(["helm_scholar_beanie", "helm_star"]);
    expect(byTestId("store-filter-helmets")!.getAttribute("aria-pressed")).toBe("true");

    await click(byTestId("store-filter-accessories"));
    expect(visibleCards()).toEqual(["face_focus_glasses", "face_star_visor", "back_study_jetpack"]);
    await click(byTestId("store-filter-colors"));
    expect(visibleCards()).toEqual(["color_nebula_violet", "color_emerald_glow"]);
    await click(byTestId("store-filter-outfits"));
    expect(visibleCards()).toEqual(["body_scholar_jacket", "body_galaxy_suit"]);
    await click(byTestId("store-filter-world"));
    expect(visibleCards()).toEqual(["world_desk_plant", "world_aura_observatory"]);
    await click(byTestId("store-filter-all"));
    expect(visibleCards()).toHaveLength(11);
  });

  it("previews a combo on the robot for free, and Cancel preview takes it off", async () => {
    await renderStore(storeState({ coins: 0 }));
    expect(byTestId("store-preview-banner")).toBeNull();

    // Even a too-expensive item can be tried on.
    await click(byTestId("store-preview-helm_star"));
    await click(byTestId("store-preview-face_focus_glasses"));
    await click(byTestId("store-preview-world_aura_observatory"));

    expect(wardrobeRebot().dataset.wearing).toBe("world:aura_observatory face:focus_glasses head:star_helmet");
    // A preview is only on the Wardrobe's REBOT, never on the others.
    expect(robot().dataset.wearing).toBeUndefined();
    // The stage is just REBOT: what's tried on is named in the banner, not under the robot.
    expect(wardrobeRebot().parentElement!.textContent).toBe("");
    expect(byTestId("store-preview-helm_star")!.getAttribute("aria-pressed")).toBe("true");
    const banner = byTestId("store-preview-banner")!;
    expect(banner.textContent).toContain("Star Helmet, Cyber Focus Glasses and Aura Observatory");
    expect(banner.textContent).toContain("760 coins");
    expect(banner.textContent).toContain("Need 760 more coins");
    expect((byTestId("store-preview-buy") as HTMLButtonElement).disabled).toBe(true);

    await click(byTestId("store-preview-cancel"));
    expect(byTestId("store-preview-banner")).toBeNull();
    expect(wardrobeRebot().dataset.wearing).toBeUndefined();
    expect(robot().dataset.wearing).toBeUndefined();
    expect(api.buyStoreItem).not.toHaveBeenCalled();
    expect(byTestId("store-coins")!.textContent).toContain("0 coins");
  });

  it("asks before buying, and Cancel buys nothing", async () => {
    await renderStore();
    await click(byTestId("store-buy-face_focus_glasses"));
    const dialog = byTestId("store-confirm")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialog.textContent).toContain("Buy Cyber Focus Glasses for 40 coins?");
    expect(document.activeElement).toBe(byTestId("store-confirm-buy"));

    await click(byTestId("store-confirm-cancel"));
    expect(byTestId("store-confirm")).toBeNull();
    expect(api.buyStoreItem).not.toHaveBeenCalled();

    // Escape closes it too.
    await click(byTestId("store-buy-face_focus_glasses"));
    await act(async () => {
      byTestId("store-confirm")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTestId("store-confirm")).toBeNull();
    expect(api.buyStoreItem).not.toHaveBeenCalled();
  });

  it("buys, wears and celebrates with the backend's reaction", async () => {
    await renderStore(storeState({ coins: 100 }));
    vi.mocked(api.buyStoreItem).mockResolvedValue(
      boughtResponse(
        "face_focus_glasses",
        storeState({ coins: 60, owned: ["face_focus_glasses"], equipped: { face: "face_focus_glasses" } }),
        reaction("Ooh, these glasses are so smart!"),
      ),
    );

    await click(byTestId("store-buy-face_focus_glasses"));
    await click(byTestId("store-confirm-buy"));

    expect(api.buyStoreItem).toHaveBeenCalledTimes(1);
    expect(api.buyStoreItem).toHaveBeenCalledWith({ session_id: "student_default", item_id: "face_focus_glasses" });
    expect(byTestId("store-coins")!.textContent).toContain("60 coins");
    expect(card("face_focus_glasses").dataset.state).toBe("worn");
    expect(byTestId("store-reaction")!.textContent).toContain("Ooh, these glasses are so smart!");
    expect(byTestId("store-notice")!.textContent).toContain("Bought Cyber Focus Glasses!");
    expect(robot().dataset.wearing).toBe("face:focus_glasses");
    // REBOT plays the reaction behavior.
    expect(robot().dataset.eyes).toBe("wink");
  });

  it("celebrates locally when the backend sends no reaction", async () => {
    await renderStore(storeState({ coins: 100 }));
    vi.mocked(api.buyStoreItem).mockResolvedValue(
      boughtResponse("face_focus_glasses", storeState({ coins: 60, owned: ["face_focus_glasses"], equipped: { face: "face_focus_glasses" } })),
    );
    await click(byTestId("store-buy-face_focus_glasses"));
    await click(byTestId("store-confirm-buy"));
    expect(byTestId("store-reaction")!.textContent).toContain("Ooh, I love it! Thank you!");
    expect(robot().dataset.eyes).toBe("excited");
  });

  it("buys a previewed combo in one confirmation", async () => {
    await renderStore(storeState({ coins: 100 }));
    await click(byTestId("store-preview-face_focus_glasses"));
    await click(byTestId("store-preview-color_nebula_violet"));
    vi.mocked(api.buyStoreItem)
      .mockResolvedValueOnce(
        boughtResponse("face_focus_glasses", storeState({ coins: 60, owned: ["face_focus_glasses"], equipped: { face: "face_focus_glasses" } })),
      )
      .mockResolvedValueOnce(
        boughtResponse(
          "color_nebula_violet",
          storeState({
            coins: 0,
            owned: ["face_focus_glasses", "color_nebula_violet"],
            equipped: { face: "face_focus_glasses", color: "color_nebula_violet" },
          }),
          reaction("Violet AND glasses? I love it!"),
        ),
      );

    await click(byTestId("store-preview-buy"));
    expect(byTestId("store-confirm")!.textContent).toContain("Buy Cyber Focus Glasses and Nebula Violet Theme for 100 coins?");
    await click(byTestId("store-confirm-buy"));

    expect(vi.mocked(api.buyStoreItem).mock.calls.map(([request]) => request.item_id)).toEqual([
      "face_focus_glasses",
      "color_nebula_violet",
    ]);
    expect(byTestId("store-coins")!.textContent).toContain("0 coins");
    expect(byTestId("store-preview-banner")).toBeNull();
    expect(byTestId("store-notice")!.textContent).toContain("Bought Cyber Focus Glasses and Nebula Violet Theme!");
    // One celebration for the combo, with the last reaction.
    expect(byTestId("store-reaction")!.textContent).toContain("Violet AND glasses? I love it!");
    expect(robot().dataset.eyes).toBe("wink");
    expect(robot().dataset.wearing).toBe("color:nebula_violet face:focus_glasses");
  });

  it("reports a combo that fails part-way, keeping what was bought", async () => {
    await renderStore(storeState({ coins: 100 }));
    await click(byTestId("store-preview-face_focus_glasses"));
    await click(byTestId("store-preview-color_nebula_violet"));
    vi.mocked(api.buyStoreItem)
      .mockResolvedValueOnce(
        boughtResponse("face_focus_glasses", storeState({ coins: 60, owned: ["face_focus_glasses"], equipped: { face: "face_focus_glasses" } })),
      )
      .mockRejectedValueOnce(new ApiError("Network error", 0));

    await click(byTestId("store-preview-buy"));
    await click(byTestId("store-confirm-buy"));

    const notice = byTestId("store-notice")!;
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("Bought Cyber Focus Glasses.");
    expect(notice.textContent).toContain("can't reach the Store");
    // What was bought is still celebrated.
    expect(byTestId("store-reaction")!.textContent).toContain("Ooh, I love it! Thank you!");
    expect(card("face_focus_glasses").dataset.state).toBe("worn");
    // The one not bought is still being previewed, on the Wardrobe's REBOT only.
    expect(byTestId("store-preview-banner")).not.toBeNull();
    expect(wardrobeRebot().dataset.wearing).toBe("color:nebula_violet face:focus_glasses");
    expect(robot().dataset.wearing).toBe("face:focus_glasses");
  });

  it("reports the real shortfall when a later combo item runs out of coins", async () => {
    await renderStore(storeState({ coins: 100 }));
    await click(byTestId("store-preview-face_focus_glasses"));
    await click(byTestId("store-preview-color_nebula_violet"));
    // Coins were also spent elsewhere, so after the glasses only 30 are left.
    const afterGlasses = storeState({ coins: 30, owned: ["face_focus_glasses"], equipped: { face: "face_focus_glasses" } });
    vi.mocked(api.buyStoreItem)
      .mockResolvedValueOnce(boughtResponse("face_focus_glasses", afterGlasses))
      .mockRejectedValueOnce(new ApiError("Not enough coins.", 400, "Not enough coins."));
    vi.mocked(api.getStoreState).mockResolvedValue(afterGlasses);

    await click(byTestId("store-preview-buy"));
    await click(byTestId("store-confirm-buy"));

    expect(byTestId("store-notice")!.textContent).toBe(
      "Bought Cyber Focus Glasses. You need 30 more coins for Nebula Violet Theme.",
    );
    expect(byTestId("store-coins")!.textContent).toContain("30 coins");
  });

  it("marks only the worn card while its slot is being emptied", async () => {
    await renderStore(
      storeState({ coins: 100, owned: ["helm_star", "helm_scholar_beanie"], equipped: { head: "helm_star" } }),
    );
    let finishRemove!: (value: Awaited<ReturnType<typeof api.unequipStoreSlot>>) => void;
    vi.mocked(api.unequipStoreSlot).mockReturnValue(new Promise((resolve) => (finishRemove = resolve)));
    await click(byTestId("store-remove-helm_star"));

    expect(byTestId("store-remove-helm_star")!.textContent).toBe("Taking off…");
    expect(byTestId("store-wear-helm_scholar_beanie")!.textContent).toBe("Wear");

    await act(async () =>
      finishRemove({
        ...storeState({ coins: 100, owned: ["helm_star", "helm_scholar_beanie"] }),
        slot: "head",
        unequipped_item_id: "helm_star",
      }),
    );
    expect(card("helm_star").dataset.state).toBe("owned");
  });

  it("explains a server-side 'not enough coins' and reloads the stale balance", async () => {
    await renderStore(storeState({ coins: 100 }));
    vi.mocked(api.buyStoreItem).mockRejectedValue(new ApiError("Not enough coins.", 400, "Not enough coins."));
    // Coins were spent elsewhere (e.g. another tab); the server knows the real balance.
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 50 }));
    await click(byTestId("store-buy-helm_scholar_beanie"));
    await click(byTestId("store-confirm-buy"));
    expect(byTestId("store-notice")!.textContent).toBe("You don't have enough coins for Scholar Beanie yet.");
    expect(byTestId("store-coins")!.textContent).toContain("50 coins");
    expect(card("helm_scholar_beanie").dataset.state).toBe("expensive");
    expect(byTestId("store-buy-helm_scholar_beanie")!.textContent).toBe("Need 40 more coins");
  });

  it("buying into a filled slot swaps the old item back into the wardrobe", async () => {
    await renderStore(
      storeState({ coins: 150, owned: ["helm_scholar_beanie"], equipped: { head: "helm_scholar_beanie" } }),
    );
    expect(robot().dataset.wearing).toBe("head:scholar_beanie");
    vi.mocked(api.buyStoreItem).mockResolvedValue({
      ...boughtResponse(
        "helm_star",
        storeState({ coins: 30, owned: ["helm_scholar_beanie", "helm_star"], equipped: { head: "helm_star" } }),
      ),
      replaced_item_id: "helm_scholar_beanie",
    });
    await click(byTestId("store-buy-helm_star"));
    await click(byTestId("store-confirm-buy"));
    expect(card("helm_star").dataset.state).toBe("worn");
    expect(card("helm_scholar_beanie").dataset.state).toBe("owned");
    expect(robot().dataset.wearing).toBe("head:star_helmet");
  });

  it("wears and removes owned items", async () => {
    await renderStore(storeState({ coins: 0, owned: ["helm_star"] }));
    vi.mocked(api.equipStoreItem).mockResolvedValue({
      ...storeState({ owned: ["helm_star"], equipped: { head: "helm_star" } }),
      equipped_item_id: "helm_star",
      replaced_item_id: null,
      reaction: null,
    });
    await click(byTestId("store-wear-helm_star"));
    expect(card("helm_star").dataset.state).toBe("worn");
    expect(robot().dataset.wearing).toBe("head:star_helmet");

    vi.mocked(api.unequipStoreSlot).mockResolvedValue({
      ...storeState({ owned: ["helm_star"] }),
      slot: "head",
      unequipped_item_id: "helm_star",
    });
    await click(byTestId("store-remove-helm_star"));
    expect(api.unequipStoreSlot).toHaveBeenCalledWith({ session_id: "student_default", slot: "head" });
    expect(card("helm_star").dataset.state).toBe("owned");
    expect(robot().dataset.wearing).toBeUndefined();
    expect(byTestId("store-notice")!.textContent).toContain("back in your wardrobe");
  });

  it("shows an offline message with a working retry", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.getStoreCatalog).mockRejectedValue(new ApiError("Network error", 0));
    vi.mocked(api.getStoreState).mockRejectedValue(new ApiError("Network error", 0));
    render(
      <RebotSessionProvider>
        <StorePanel />
      </RebotSessionProvider>,
    );
    await act(async () => {});
    expect(byTestId("store-offline")).not.toBeNull();
    expect(byTestId("store-coins")!.textContent).toContain("— coins");
    expect(visibleCards()).toEqual([]);

    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 48 }));
    await click(byTestId("store-retry"));
    expect(byTestId("store-offline")).toBeNull();
    expect(byTestId("store-coins")!.textContent).toContain("48 coins");
    expect(visibleCards()).toHaveLength(11);
  });
});

describe("StorePanel helpers", () => {
  it("rounds the study nudge up to whole 25-minute sprints", () => {
    expect(studyMinutesFor(0)).toBe(0);
    expect(studyMinutesFor(1)).toBe(25);
    expect(studyMinutesFor(20)).toBe(25);
    expect(studyMinutesFor(21)).toBe(50);
  });

  it("ties a running action to the card that started it", () => {
    const helm = itemFixture("helm_star");
    const beanie = itemFixture("helm_scholar_beanie");
    expect(isActingOn(null, helm, "affordable")).toBe(false);
    expect(isActingOn({ kind: "buy", target: "helm_star" }, helm, "affordable")).toBe(true);
    expect(isActingOn({ kind: "buy", target: "helm_star" }, beanie, "affordable")).toBe(false);
    expect(isActingOn({ kind: "equip", target: "helm_star" }, helm, "owned")).toBe(true);
    expect(isActingOn({ kind: "unequip", target: "head" }, helm, "worn")).toBe(true);
    expect(isActingOn({ kind: "unequip", target: "head" }, beanie, "owned")).toBe(false);
    expect(isActingOn({ kind: "unequip", target: "head" }, beanie, "affordable")).toBe(false);
  });

  it("words each Store error", () => {
    const helm = itemFixture("helm_star");
    expect(describeStoreError(new ApiError("x", 403), helm, 0)).toContain("buy Star Helmet before");
    expect(describeStoreError(new ApiError("x", 404), helm, 0)).toContain("isn't in the Store");
    expect(describeStoreError(new ApiError("x", 409), helm, 0)).toContain("weren't charged again");
    expect(describeStoreError(new ApiError("x", 500), helm, 0)).toContain("HTTP 500");
    expect(describeStoreError(new Error("boom"), helm, 0)).toContain("can't reach the Store");
  });
});
