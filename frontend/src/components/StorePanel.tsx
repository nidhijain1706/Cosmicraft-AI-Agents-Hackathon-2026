"use client";

/**
 * Store tab: spend study coins on things for REVA to wear (docs/API_CONTRACTS.md §7).
 *
 * - The coin balance is always shown at the top.
 * - Filters: All, Themes (sets like Cricket or Space, tried on in one go)
 *   and the 5 Store categories.
 * - Body colors opens with the Paint Studio: a palette plus a picker for any
 *   colour. Trying colours is free; painting needs the studio, bought once.
 * - Every card is in one of 4 states: can afford (Preview + Buy), too
 *   expensive (Preview, and a disabled Buy saying how many coins are missing),
 *   owned (Wear) or worn (Remove).
 * - Preview is a free try-on on the robot. Several slots can be previewed at
 *   once; the banner offers Buy (the whole combo) or Cancel preview. Leaving
 *   the Wardrobe page cancels it too (see `AppWorkspace`).
 * - Buying asks first ("Buy <name> for <price> coins?"), then REVA
 *   celebrates with the backend's reaction, or a local one if it sent none.
 *
 * Wallet state and the preview live in `useStore` (through `useRevaStore`),
 * so the robot pane draws the same thing this tab shows.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import { RevaThumbnail } from "@/components/reva3d/RevaThumbnail";
import { useRevaRobot, useRevaSession, useRevaStore } from "@/components/RevaSession";
import { ApiError } from "@/lib/api";
import { STORE_PURCHASE_BEHAVIOR } from "@/lib/sampleBehaviors";
import { PAINT_STUDIO_DEFAULT, type StorePendingAction, type StoreValue } from "@/lib/useStore";
import type { ReactionPayload, StoreCategory, StoreItem, StoreTheme, WearableSlot } from "@/types/reva";

export type StoreFilter = StoreCategory | "all" | "themes";

/** Filter pills, in order. `all` shows everything; `themes` shows one themed set at a time. */
export const STORE_FILTERS: ReadonlyArray<{ id: StoreFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "themes", label: "Themes" },
  { id: "helmets", label: "Headwear" },
  { id: "outfits", label: "Outfits" },
  { id: "accessories", label: "Accessories" },
  { id: "colors", label: "Body colors" },
  { id: "world", label: "World items" },
];

const SLOT_LABELS: Record<WearableSlot, string> = {
  head: "Head",
  face: "Face",
  back: "Back",
  body: "Outfit",
  hand: "Hand",
  color: "Body color",
  world: "World",
};

/**
 * Coins a completed 25-minute sprint earns. Mirrors the backend default
 * (`COINS_PER_25M`); used only to word the "study N minutes" nudge.
 */
export const COINS_PER_25_MINUTES = 20;

/** The Paint Studio's palette. Any other colour comes from the picker. */
export const PAINT_SWATCHES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: "Cobalt", hex: "#2350FF" },
  { name: "Sky", hex: "#38BDF8" },
  { name: "Teal", hex: "#14B8A6" },
  { name: "Mint", hex: "#2FCB8A" },
  { name: "Lime", hex: "#84CC16" },
  { name: "Sunflower", hex: "#FFC83D" },
  { name: "Orange", hex: "#F97316" },
  { name: "Tomato", hex: "#FF5B3A" },
  { name: "Cherry", hex: "#DC2626" },
  { name: "Bubblegum", hex: "#F472B6" },
  { name: "Grape", hex: "#A855F7" },
  { name: "Violet", hex: "#7C3AED" },
  { name: "Cocoa", hex: "#92400E" },
  { name: "Slate", hex: "#64748B" },
  { name: "Ink", hex: "#121A33" },
  { name: "Pearl", hex: "#E2E8F0" },
];

/** A Paint Studio item drawn in a colour (the thumbnail and the robot need one). */
function paintedStudio(item: StoreItem, hex: string | null): StoreItem {
  return item.customizable ? { ...item, color_hex: hex ?? PAINT_STUDIO_DEFAULT } : item;
}

export type StoreCardState = "worn" | "owned" | "affordable" | "expensive";

export function cardStateFor(item: StoreItem, store: Pick<StoreValue, "coins" | "ownedItems" | "equippedItems">): StoreCardState {
  if (store.ownedItems.includes(item.id)) {
    return store.equippedItems[item.slot] === item.id ? "worn" : "owned";
  }
  return store.coins >= item.price ? "affordable" : "expensive";
}

/** Study time that earns `coinsNeeded`, rounded up to whole 25-minute sprints. */
export function studyMinutesFor(coinsNeeded: number): number {
  if (coinsNeeded <= 0) return 0;
  return Math.ceil(coinsNeeded / COINS_PER_25_MINUTES) * 25;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Friendly text for a failed Store request. */
export function describeStoreError(error: unknown, item: StoreItem | undefined, coins: number): string {
  const name = item?.name ?? "that item";
  if (!(error instanceof ApiError) || error.status === 0) {
    return "I can't reach the Store right now. Is the REVA backend running? Try again in a moment.";
  }
  switch (error.status) {
    case 400: {
      const short = item ? item.price - coins : 0;
      return short > 0
        ? `You need ${plural(short, "more coin")} for ${name}.`
        : `You don't have enough coins for ${name} yet.`;
    }
    case 403:
      return `You need to buy ${name} before REVA can wear it.`;
    case 404:
      return `${name} isn't in the Store anymore.`;
    case 409:
      return `You already own ${name}, so you weren't charged again. It's in your wardrobe.`;
    default:
      return `Something went wrong in the Store (HTTP ${error.status}). Please try again.`;
  }
}

/** Whether this card's own button started the running action. Removing a
 *  slot only touches the worn card, not the others in that slot. */
export function isActingOn(pending: StorePendingAction | null, item: StoreItem, state: StoreCardState): boolean {
  if (!pending) return false;
  if (pending.kind === "unequip") return state === "worn" && pending.target === item.slot;
  return pending.target === item.id;
}

interface Notice {
  tone: "info" | "error";
  text: string;
}

/** The coin glyph from the frames: a Sunflower ring with an Ink centre. */
function CoinIcon({ className = "size-[18px]" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="8.25" fill="var(--tb-sunflower)" stroke="var(--tb-ink)" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="4" fill="none" stroke="var(--tb-ink)" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="1.6" fill="var(--tb-ink)" />
    </svg>
  );
}

export function StorePanel() {
  const titleId = useId();
  const store = useRevaStore();
  const { playBehavior } = useRevaSession();
  const { pose, speaking } = useRevaRobot();
  const { status, catalog, coins, previewItems, previewing, pending, itemById, displayedWearables } = store;
  /** Bumped on every try-on so the big REVA squashes. */
  const [squash, setSquash] = useState(0);

  const [filter, setFilter] = useState<StoreFilter>("all");
  const [themeId, setThemeId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [reaction, setReaction] = useState<string | null>(null);
  /** Items waiting for "Buy ... ?" to be confirmed. */
  const [confirming, setConfirming] = useState<StoreItem[] | null>(null);
  const [buying, setBuying] = useState(false);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const busy = buying || pending !== null;
  const theme: StoreTheme | undefined = store.themes.find((t) => t.id === themeId) ?? store.themes[0];
  const studio = catalog.find((item) => item.customizable);
  const items =
    filter === "all"
      ? catalog
      : filter === "themes"
        ? catalog.filter((item) => theme && item.theme === theme.id)
        : catalog.filter((item) => item.category === filter && !(filter === "colors" && item.customizable));
  const previewed = Object.values(previewItems)
    .map((itemId) => (itemId ? itemById(itemId) : undefined))
    .filter((item): item is StoreItem => item !== undefined);
  const previewTotal = previewed.reduce((sum, item) => sum + item.price, 0);

  useEffect(() => {
    if (confirming) confirmButtonRef.current?.focus();
  }, [confirming]);

  function celebrate(itemReaction: ReactionPayload | null) {
    const behavior = itemReaction?.behavior ?? STORE_PURCHASE_BEHAVIOR;
    setReaction(itemReaction?.dialogue || behavior.dialogue || STORE_PURCHASE_BEHAVIOR.dialogue);
    playBehavior(behavior);
  }

  function askToBuy(toBuy: StoreItem[]) {
    if (busy || toBuy.length === 0) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setNotice(null);
    setConfirming(toBuy);
  }

  function closeConfirm() {
    setConfirming(null);
    // The button that opened it may be gone (e.g. the card is now "Wear").
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) target.focus();
  }

  async function confirmBuy() {
    const toBuy = confirming;
    if (!toBuy || buying) return;
    setConfirming(null);
    setBuying(true);
    setReaction(null);
    const bought: string[] = [];
    // The balance after each purchase, so a later failure reports the real shortfall.
    let latestCoins = store.coins;
    let lastReaction: ReactionPayload | null = null;
    try {
      // One at a time: each purchase is atomic on the server, so a failure
      // part-way leaves the earlier ones bought (and says so).
      for (const item of toBuy) {
        try {
          const response = await store.buyItem(item.id);
          if (!response) {
            setNotice({ tone: "info", text: "Another Store action is still running. Try again in a moment." });
            return;
          }
          bought.push(item.name);
          latestCoins = response.coins;
          lastReaction = response.reaction ?? lastReaction;
        } catch (error) {
          const prefix = bought.length > 0 ? `Bought ${joinNames(bought)}. ` : "";
          setNotice({ tone: "error", text: prefix + describeStoreError(error, item, latestCoins) });
          return;
        }
      }
      // The Paint Studio comes with the colour being tried on.
      const chosen = store.previewPaint;
      if (studio && chosen && toBuy.some((item) => item.id === studio.id)) {
        try {
          await store.paint(chosen);
        } catch (error) {
          setNotice({
            tone: "error",
            text: `Bought ${joinNames(bought)}, but ${describeStoreError(error, studio, latestCoins)}`,
          });
          return;
        }
      }
      setNotice({
        tone: "info",
        text: `Bought ${joinNames(bought)}! REVA is wearing ${bought.length === 1 ? "it" : "them"} now.`,
      });
    } finally {
      // One celebration for the whole purchase, even if a later item failed.
      if (bought.length > 0) celebrate(lastReaction);
      setBuying(false);
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target?.isConnected) target.focus();
    }
  }

  async function wear(item: StoreItem) {
    setNotice(null);
    setReaction(null);
    try {
      const response = await store.equipItem(item.id);
      if (!response) return;
      if (response.reaction) {
        setReaction(response.reaction.dialogue || response.reaction.behavior.dialogue);
        playBehavior(response.reaction.behavior);
      }
      setNotice({ tone: "info", text: `REVA is wearing ${item.name}.` });
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void store.refreshStoreState();
      setNotice({ tone: "error", text: describeStoreError(error, item, store.coins) });
    }
  }

  async function remove(item: StoreItem) {
    setNotice(null);
    setReaction(null);
    try {
      const response = await store.unequipSlot(item.slot);
      if (!response) return;
      setNotice({ tone: "info", text: `${item.name} is back in your wardrobe. Wear it again anytime for free.` });
    } catch (error) {
      setNotice({ tone: "error", text: describeStoreError(error, item, store.coins) });
    }
  }

  async function applyPaint(hex: string) {
    setNotice(null);
    setReaction(null);
    try {
      const response = await store.paint(hex);
      if (!response) return;
      store.clearPreview();
      setNotice({ tone: "info", text: "REVA is painted in your colour. It shows everywhere REVA does." });
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void store.refreshStoreState();
      setNotice({ tone: "error", text: describeStoreError(error, studio, store.coins) });
    }
  }

  /** Try on every piece of a theme that isn't already worn. */
  function previewTheme(pieces: StoreItem[]) {
    for (const item of pieces) {
      const worn = store.equippedItems[item.slot] === item.id;
      if (!worn && previewItems[item.slot] !== item.id) store.previewItem(item.id);
    }
    setSquash((n) => n + 1);
  }

  function onConfirmKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirm();
    }
  }

  const confirmTotal = confirming?.reduce((sum, item) => sum + item.price, 0) ?? 0;
  const comboShortBy = Math.max(0, previewTotal - coins);

  const worn = Object.values(store.equippedItems)
    .map((itemId) => (itemId ? itemById(itemId) : undefined))
    .filter((item): item is StoreItem => item !== undefined);

  return (
    <section aria-labelledby={titleId} data-testid="store-panel" className="flex flex-col gap-6">
      <h2 id={titleId} className="sr-only">
        Store
      </h2>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* The stage: REVA big on a Mint card, wearing what's on or being tried on. */}
        <div className="relative flex h-[340px] sm:h-[clamp(420px,calc(100vh-220px),720px)] flex-col overflow-hidden rounded-[28px] bg-tb-mint xl:sticky xl:top-0">
          <RevaAvatar
            eyes={pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={speaking}
            wearables={displayedWearables}
            squash={squash}
            framing="full"
            label="REVA in the wardrobe"
            testId="wardrobe-reva"
            className="min-h-0 flex-1 px-[12%] pt-[8%]"
          />
          <div className="flex items-end justify-between gap-4 px-7 pb-7">
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-tb-ink/70">{previewing ? "Trying on" : "Wearing"}</p>
              <p className="font-display text-[clamp(28px,3.4vw,44px)] leading-[1.05] tracking-[-0.03em] text-tb-ink">
                {previewing
                  ? joinNames(previewed.map((item) => item.name))
                  : worn.length > 0
                    ? joinNames(worn.map((item) => item.name))
                    : "Just REVA"}
              </p>
            </div>
            {previewing && (
              <button
                type="button"
                onClick={store.clearPreview}
                className="shrink-0 rounded text-[16.5px] font-medium text-tb-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-ink"
              >
                Take off
              </button>
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="Filter the Store by category" className="flex flex-wrap gap-1">
              {STORE_FILTERS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={filter === option.id}
                  data-testid={`store-filter-${option.id}`}
                  onClick={() => setFilter(option.id)}
                  className={`rounded-full px-2.5 py-1.5 text-[16px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt ${
                    filter === option.id ? "font-medium text-tb-ink" : "text-tb-muted hover:text-tb-ink"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p
              data-testid="store-coins"
              aria-live="polite"
              className="sr-only"
            >
              <CoinIcon />
              {status === "ready" ? plural(coins, "coin") : "— coins"}
            </p>
          </div>

          {reaction && (
            <p
              data-testid="store-reaction"
              className="rounded-[20px] rounded-tl-md bg-tb-cloud px-4 py-3 text-[16.5px] text-tb-ink"
            >
              <span className="font-medium">REVA:</span> {reaction}
            </p>
          )}

          {notice && (
            <p
              role={notice.tone === "error" ? "alert" : "status"}
              data-testid="store-notice"
              className={`flex items-center gap-2 rounded-[16px] px-4 py-3 text-[15px] text-tb-ink ${
                notice.tone === "error" ? "bg-tb-sunflower-tint" : "bg-tb-mint-tint"
              }`}
            >
              {notice.tone !== "error" && (
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-tb-mint text-[11px] font-bold">
                  ✓
                </span>
              )}
              <span>{notice.text}</span>
            </p>
          )}

          {status === "loading" && (
            <p data-testid="store-loading" className="text-[16.5px] text-tb-muted">
              Loading the Store…
            </p>
          )}

          {status === "offline" && (
            <div
              role="alert"
              data-testid="store-offline"
              className="flex flex-wrap items-center gap-3 rounded-[16px] bg-tb-sunflower-tint p-4 text-[15px] text-tb-ink"
            >
              <p className="flex-1">I can&apos;t reach the Store right now. Is the REVA backend running?</p>
              <button
                type="button"
                data-testid="store-retry"
                onClick={() => void store.refreshStoreState()}
                className="rounded-full bg-white px-4 py-1.5 font-medium"
              >
                Try again
              </button>
            </div>
          )}

          {status === "ready" && filter === "themes" && store.themes.length > 0 && theme && (
            <ThemePicker
              themes={store.themes}
              current={theme}
              pieces={items}
              coins={coins}
              ownedItems={store.ownedItems}
              equippedItems={store.equippedItems}
              onPick={setThemeId}
              onTryAll={() => previewTheme(items)}
            />
          )}

          {status === "ready" && filter === "colors" && studio && (
            <PaintStudio
              studio={studio}
              owned={store.ownedItems.includes(studio.id)}
              wearing={store.equippedItems[studio.slot] === studio.id}
              savedHex={store.customColorHex}
              previewHex={previewItems[studio.slot] === studio.id ? store.previewPaint : null}
              coins={coins}
              busy={busy}
              painting={pending?.kind === "paint"}
              onPick={(hex) => {
                store.previewPaintColor(hex);
                setSquash((n) => n + 1);
              }}
              onUnlock={() => askToBuy([studio])}
              onPaint={(hex) => void applyPaint(hex)}
            />
          )}

          {status === "ready" && items.length === 0 && (
            <p className="text-[16.5px] text-tb-muted">
              {filter === "themes" ? "No themes yet." : "Nothing in this category yet."}
            </p>
          )}

          {status === "ready" && items.length > 0 && (
            <ul className="flex flex-col">
              {items.map((item) => {
                const state = cardStateFor(item, store);
                return (
                  <StoreCard
                    key={item.id}
                    item={paintedStudio(item, store.customColorHex)}
                    state={state}
                    coins={coins}
                    previewed={previewItems[item.slot] === item.id}
                    busy={busy}
                    acting={isActingOn(pending, item, state)}
                    onPreview={() => {
                      store.previewItem(item.id);
                      setSquash((n) => n + 1);
                    }}
                    onBuy={() => askToBuy([item])}
                    onWear={() => void wear(item)}
                    onRemove={() => void remove(item)}
                  />
                );
              })}
            </ul>
          )}

          {/* The Ink bar: a pending try-on, then the "Buy ...?" question. */}
          {confirming ? (
            <div
              role="alertdialog"
              aria-labelledby={`${titleId}-confirm`}
              data-testid="store-confirm"
              onKeyDown={onConfirmKeyDown}
              className="sticky bottom-4 mt-auto flex flex-wrap items-center gap-4 rounded-[24px] bg-tb-ink p-4 pl-6 text-white"
            >
              <div className="min-w-0 flex-1">
                <p id={`${titleId}-confirm`} className="text-[17px] font-medium">
                  Buy {joinNames(confirming.map((item) => item.name))} for {plural(confirmTotal, "coin")}?
                </p>
                <p className="text-[15px] text-white/70">You&apos;ll have {plural(Math.max(0, coins - confirmTotal), "coin")} left.</p>
              </div>
              <button
                type="button"
                data-testid="store-confirm-cancel"
                onClick={closeConfirm}
                className="rounded-full px-4 py-2.5 text-[16.5px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Cancel
              </button>
              <button
                ref={confirmButtonRef}
                type="button"
                data-testid="store-confirm-buy"
                onClick={() => void confirmBuy()}
                className="rounded-full bg-tb-mint px-6 py-3 text-[17px] font-medium text-tb-ink hover:bg-tb-mint-floor focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Buy
              </button>
            </div>
          ) : (
            previewing && (
              <div
                data-testid="store-preview-banner"
                className="sticky bottom-4 mt-auto flex flex-wrap items-center gap-4 rounded-[24px] bg-tb-ink p-4 pl-6 text-white"
              >
                <p className="min-w-0 flex-1 text-[15px] text-white/70">
                  <span className="block text-[17px] font-medium text-white">Previewing, not bought yet</span>
                  {joinNames(previewed.map((item) => item.name))} ({plural(previewTotal, "coin")})
                  {comboShortBy > 0 && <span className="block">Need {plural(comboShortBy, "more coin")}.</span>}
                </p>
                <button
                  type="button"
                  data-testid="store-preview-cancel"
                  onClick={store.clearPreview}
                  className="rounded-full px-4 py-2.5 text-[16.5px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Cancel preview
                </button>
                <button
                  type="button"
                  data-testid="store-preview-buy"
                  disabled={busy || comboShortBy > 0}
                  onClick={() => askToBuy(previewed)}
                  className="rounded-full bg-tb-mint px-6 py-3 text-[17px] font-medium text-tb-ink hover:bg-tb-mint-floor disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Buy
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}

function StoreCard({
  item,
  state,
  coins,
  previewed,
  busy,
  acting,
  onPreview,
  onBuy,
  onWear,
  onRemove,
}: {
  item: StoreItem;
  state: StoreCardState;
  coins: number;
  previewed: boolean;
  busy: boolean;
  acting: boolean;
  onPreview: () => void;
  onBuy: () => void;
  onWear: () => void;
  onRemove: () => void;
}) {
  const coinsNeeded = Math.max(0, item.price - coins);
  const button =
    "rounded-full px-3.5 py-1.5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
  const previewButton = (
    <button
      type="button"
      aria-pressed={previewed}
      data-testid={`store-preview-${item.id}`}
      onClick={onPreview}
      className={`${button} ${previewed ? "bg-white text-tb-ink" : "text-tb-ink hover:bg-tb-cloud"}`}
    >
      {previewed ? "Previewing" : "Preview"}
    </button>
  );
  const statusText =
    state === "worn" ? "Wearing" : state === "owned" ? "Owned" : null;

  return (
    <li
      data-testid={`store-item-${item.id}`}
      data-state={state}
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-tb-cloud-floor px-3 py-3.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto_auto] ${
        previewed ? "rounded-[18px] border-transparent bg-tb-cloud" : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        {/* What the item looks like on REVA, without having to preview it.
            Stills from one shared renderer, so a long list doesn't open a
            WebGL context per row. */}
        <div
          className={`relative size-14 shrink-0 overflow-hidden rounded-[16px] ${previewed ? "bg-white" : "bg-tb-cloud"}`}
        >
          <RevaThumbnail
            wearables={{ [item.slot]: item }}
            label={`${item.name} on REVA`}
            testId="store-thumb"
            className="absolute inset-x-0 bottom-0 h-full w-full"
          />
          {previewed && (
            <span aria-hidden="true" className="absolute top-1 right-1 size-2.5 rounded-full bg-tb-mint ring-2 ring-white" />
          )}
        </div>
        <div className="min-w-0">
          <h3
            className={`truncate text-[17px] ${previewed ? "font-medium" : ""} ${
              state === "expensive" ? "text-tb-muted" : "text-tb-ink"
            }`}
          >
            {item.name}
          </h3>
          <p className="truncate text-[13px] text-tb-muted" title={item.description}>
            {SLOT_LABELS[item.slot]}
            {item.badge !== "starter" && <span className="capitalize"> · {item.badge}</span>} · {item.description}
          </p>
        </div>
      </div>


      <div className="col-span-2 flex flex-wrap items-center gap-1 sm:col-span-1 sm:justify-end">
        {statusText && <span className="px-2 text-[15px] text-tb-muted">{statusText}</span>}
        {state === "affordable" && (
          <>
            {previewButton}
            <button
              type="button"
              data-testid={`store-buy-${item.id}`}
              disabled={busy}
              onClick={onBuy}
              className={`${button} bg-tb-ink text-white`}
            >
              {acting ? "Buying…" : "Buy"}
            </button>
          </>
        )}
        {state === "expensive" && (
          <>
            {previewButton}
            <button
              type="button"
              data-testid={`store-buy-${item.id}`}
              disabled
              className={`${button} text-tb-muted`}
            >
              Need {plural(coinsNeeded, "more coin")}
            </button>
          </>
        )}
        {state === "owned" && (
          <button
            type="button"
            data-testid={`store-wear-${item.id}`}
            disabled={busy}
            onClick={onWear}
            className={`${button} bg-tb-mint text-tb-ink hover:bg-tb-mint-floor`}
          >
            {acting ? "Putting on…" : "Wear"}
          </button>
        )}
        {state === "worn" && (
          <button
            type="button"
            data-testid={`store-remove-${item.id}`}
            disabled={busy}
            onClick={onRemove}
            className={`${button} text-tb-ink hover:bg-tb-cloud`}
          >
            {acting ? "Taking off…" : "Remove"}
          </button>
        )}
      </div>
      <span
        data-testid="store-price"
        className="flex items-center gap-1.5 justify-self-end text-[17px] font-medium tabular-nums text-tb-ink max-sm:col-start-2 max-sm:row-start-1"
      >
        <CoinIcon />
        <span className="sr-only">{plural(item.price, "coin")}</span>
        <span aria-hidden="true">{item.price}</span>
      </span>
      {state === "expensive" && (
        <p data-testid={`store-nudge-${item.id}`} className="col-span-full text-[13px] text-tb-muted">
          REVA: “Study {studyMinutesFor(coinsNeeded)} minutes and you&apos;ll have it!”
        </p>
      )}
    </li>
  );
}

const PILL =
  "rounded-full px-4 py-2 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

/** Theme chips, then the picked theme's card with "Try on the whole set". */
function ThemePicker({
  themes,
  current,
  pieces,
  coins,
  ownedItems,
  equippedItems,
  onPick,
  onTryAll,
}: {
  themes: StoreTheme[];
  current: StoreTheme;
  pieces: StoreItem[];
  coins: number;
  ownedItems: string[];
  equippedItems: StoreValue["equippedItems"];
  onPick: (themeId: string) => void;
  onTryAll: () => void;
}) {
  const toBuy = pieces.filter((item) => !ownedItems.includes(item.id));
  const cost = toBuy.reduce((sum, item) => sum + item.price, 0);
  const allWorn = pieces.length > 0 && pieces.every((item) => equippedItems[item.slot] === item.id);
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Pick a theme" className="flex flex-wrap gap-2">
        {themes.map((theme) => (
          <button
            key={theme.id}
            type="button"
            aria-pressed={theme.id === current.id}
            data-testid={`store-theme-${theme.id}`}
            onClick={() => onPick(theme.id)}
            className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[15px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt ${
              theme.id === current.id
                ? "border-tb-ink bg-tb-ink font-medium text-white"
                : "border-tb-cloud-floor text-tb-ink hover:bg-tb-cloud"
            }`}
          >
            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: theme.accent_hex }} />
            {theme.name}
          </button>
        ))}
      </div>
      <div
        data-testid="store-theme-card"
        className="flex flex-wrap items-center gap-4 rounded-[22px] border-l-[6px] bg-tb-cloud px-5 py-4"
        style={{ borderLeftColor: current.accent_hex }}
      >
        <div className="min-w-0 flex-1">
          <h3 className="text-[19px] font-medium text-tb-ink">{current.name}</h3>
          <p className="text-[15px] text-tb-muted">{current.description}</p>
          <p data-testid="store-theme-summary" className="mt-1 text-[14px] text-tb-muted">
            {plural(pieces.length, "piece")}
            {toBuy.length === 0
              ? " · you own the whole set"
              : ` · ${plural(cost, "coin")} for the ${toBuy.length === pieces.length ? "set" : `${toBuy.length} you don't own`}`}
            {toBuy.length > 0 && cost > coins && ` · need ${plural(cost - coins, "more coin")}`}
          </p>
        </div>
        {!allWorn && (
          <button
            type="button"
            data-testid="store-theme-try"
            onClick={onTryAll}
            className={`${PILL} bg-white text-tb-ink hover:bg-tb-cloud-floor`}
          >
            Try on the whole set
          </button>
        )}
      </div>
    </div>
  );
}

/** The palette: try any colour for free; paint REVA once the studio is owned. */
function PaintStudio({
  studio,
  owned,
  wearing,
  savedHex,
  previewHex,
  coins,
  busy,
  painting,
  onPick,
  onUnlock,
  onPaint,
}: {
  studio: StoreItem;
  owned: boolean;
  wearing: boolean;
  savedHex: string | null;
  previewHex: string | null;
  coins: number;
  busy: boolean;
  painting: boolean;
  onPick: (hex: string) => void;
  onUnlock: () => void;
  onPaint: (hex: string) => void;
}) {
  const current = (previewHex ?? savedHex ?? PAINT_STUDIO_DEFAULT).toUpperCase();
  const isWorn = wearing && !previewHex && savedHex?.toUpperCase() === current;
  const short = Math.max(0, studio.price - coins);
  return (
    <section
      aria-labelledby="paint-studio-title"
      data-testid="paint-studio"
      className="flex flex-col gap-4 rounded-[24px] border border-tb-cloud-floor p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="paint-studio-title" className="text-[19px] font-medium text-tb-ink">
            Paint Studio
          </h3>
          <p className="text-[15px] text-tb-muted">
            {owned
              ? "Pick any colour for REVA's headphones, hands and base."
              : "Try any colour for free. Unlock the studio once to paint REVA for real."}
          </p>
        </div>
        {!owned && (
          <span className="flex items-center gap-1.5 text-[17px] font-medium tabular-nums text-tb-ink">
            <CoinIcon />
            <span className="sr-only">{plural(studio.price, "coin")}</span>
            <span aria-hidden="true">{studio.price}</span>
          </span>
        )}
      </div>

      <div role="group" aria-label="Colours" className="grid grid-cols-8 gap-2.5">
        {PAINT_SWATCHES.map((swatch) => {
          const picked = swatch.hex === current;
          return (
            <button
              key={swatch.hex}
              type="button"
              aria-label={swatch.name}
              aria-pressed={picked}
              title={swatch.name}
              data-testid={`paint-swatch-${swatch.name.toLowerCase()}`}
              onClick={() => onPick(swatch.hex)}
              style={{ backgroundColor: swatch.hex }}
              className={`aspect-square w-full rounded-full ring-offset-2 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt ${
                picked ? "scale-110 ring-[3px] ring-tb-ink" : "ring-1 ring-black/10"
              }`}
            />
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 rounded-full bg-tb-cloud py-1.5 pr-4 pl-1.5 text-[15px] font-medium text-tb-ink">
          <input
            type="color"
            data-testid="paint-custom"
            value={current.toLowerCase()}
            onChange={(event) => onPick(event.target.value.toUpperCase())}
            className="size-8 cursor-pointer rounded-full border-0 bg-transparent p-0"
          />
          Any colour
        </label>
        <span data-testid="paint-current" className="font-mono text-[14px] text-tb-muted">
          {current}
        </span>
        <span className="flex-1" />
        {owned ? (
          isWorn ? (
            <span className="text-[15px] text-tb-muted">REVA is wearing this colour</span>
          ) : (
            <button
              type="button"
              data-testid="paint-apply"
              disabled={busy}
              onClick={() => onPaint(current)}
              className={`${PILL} bg-tb-ink text-white`}
            >
              {painting ? "Painting…" : "Paint REVA"}
            </button>
          )
        ) : short > 0 ? (
          <button type="button" data-testid="paint-unlock" disabled className={`${PILL} text-tb-muted`}>
            Need {plural(short, "more coin")}
          </button>
        ) : (
          <button
            type="button"
            data-testid="paint-unlock"
            disabled={busy}
            onClick={onUnlock}
            className={`${PILL} bg-tb-ink text-white`}
          >
            Unlock and paint
          </button>
        )}
      </div>
    </section>
  );
}
