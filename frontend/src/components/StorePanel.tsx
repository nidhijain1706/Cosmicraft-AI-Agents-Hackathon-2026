"use client";

/**
 * Store tab: spend study coins on things for REVA to wear (docs/API_CONTRACTS.md §7).
 *
 * - The coin balance is always shown at the top.
 * - Filters: All plus the 5 Store categories.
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

import { RevaRobot } from "@/components/RevaRobot";
import { useRevaSession, useRevaStore } from "@/components/RevaSession";
import { ApiError } from "@/lib/api";
import { STORE_PURCHASE_BEHAVIOR } from "@/lib/sampleBehaviors";
import type { StorePendingAction, StoreValue } from "@/lib/useStore";
import type { ReactionPayload, StoreCategory, StoreItem, WearableSlot } from "@/types/reva";

/** Filter pills, in order. `all` shows everything. */
export const STORE_FILTERS: ReadonlyArray<{ id: StoreCategory | "all"; label: string }> = [
  { id: "all", label: "All" },
  { id: "helmets", label: "Helmets" },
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
  color: "Body color",
  world: "World",
};

/**
 * Coins a completed 25-minute sprint earns. Mirrors the backend default
 * (`COINS_PER_25M`); used only to word the "study N minutes" nudge.
 */
export const COINS_PER_25_MINUTES = 20;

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

export function StorePanel() {
  const titleId = useId();
  const store = useRevaStore();
  const { playBehavior } = useRevaSession();
  const { status, catalog, coins, previewItems, previewing, pending, itemById } = store;

  const [filter, setFilter] = useState<StoreCategory | "all">("all");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [reaction, setReaction] = useState<string | null>(null);
  /** Items waiting for "Buy ... ?" to be confirmed. */
  const [confirming, setConfirming] = useState<StoreItem[] | null>(null);
  const [buying, setBuying] = useState(false);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const busy = buying || pending !== null;
  const items = filter === "all" ? catalog : catalog.filter((item) => item.category === filter);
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

  function onConfirmKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirm();
    }
  }

  const confirmTotal = confirming?.reduce((sum, item) => sum + item.price, 0) ?? 0;
  const comboShortBy = Math.max(0, previewTotal - coins);

  return (
    <section aria-labelledby={titleId} data-testid="store-panel" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={titleId} className="text-base font-semibold text-slate-100">
            Store
          </h2>
          <p className="text-sm text-slate-400">
            Earn coins in Focus Mode, then dress REVA up. Preview is free and changes nothing.
          </p>
        </div>
        <p
          data-testid="store-coins"
          aria-live="polite"
          className="flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-sm font-semibold text-amber-200"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4">
            <circle cx="10" cy="10" r="8" fill="#FBBF24" stroke="#B45309" strokeWidth="1.5" />
            <path d="M10 5.5v9M7.5 8h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4" fill="none" stroke="#92400E" strokeWidth="1.4" />
          </svg>
          {status === "ready" ? plural(coins, "coin") : "— coins"}
        </p>
      </div>

      {previewing && (
        <div
          data-testid="store-preview-banner"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/50 bg-amber-400/10 p-3 text-sm text-amber-100"
        >
          <p className="flex-1">
            <span className="font-semibold">Previewing, not bought yet:</span>{" "}
            {joinNames(previewed.map((item) => item.name))} ({plural(previewTotal, "coin")})
            {comboShortBy > 0 && <span className="block text-amber-200/80">Need {plural(comboShortBy, "more coin")}.</span>}
          </p>
          <button
            type="button"
            data-testid="store-preview-buy"
            disabled={busy || comboShortBy > 0}
            onClick={() => askToBuy(previewed)}
            className="rounded-lg bg-amber-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Buy
          </button>
          <button
            type="button"
            data-testid="store-preview-cancel"
            onClick={store.clearPreview}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 hover:border-slate-400"
          >
            Cancel preview
          </button>
        </div>
      )}

      {confirming && (
        <div
          role="alertdialog"
          aria-labelledby={`${titleId}-confirm`}
          data-testid="store-confirm"
          onKeyDown={onConfirmKeyDown}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-400/50 bg-sky-400/10 p-3 text-sm text-sky-100"
        >
          <p id={`${titleId}-confirm`} className="flex-1 font-medium">
            Buy {joinNames(confirming.map((item) => item.name))} for {plural(confirmTotal, "coin")}?
          </p>
          <button
            ref={confirmButtonRef}
            type="button"
            data-testid="store-confirm-buy"
            onClick={() => void confirmBuy()}
            className="rounded-lg bg-sky-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-300"
          >
            Buy
          </button>
          <button
            type="button"
            data-testid="store-confirm-cancel"
            onClick={closeConfirm}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 hover:border-slate-400"
          >
            Cancel
          </button>
        </div>
      )}

      {reaction && (
        <p
          data-testid="store-reaction"
          className="rounded-2xl rounded-tl-sm border border-sky-400/30 bg-sky-400/10 px-4 py-2 text-sm text-sky-100"
        >
          <span className="font-semibold">REVA:</span> {reaction}
        </p>
      )}

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          data-testid="store-notice"
          className={`rounded-xl border p-3 text-sm ${
            notice.tone === "error"
              ? "border-amber-400/40 bg-amber-400/10 text-amber-100"
              : "border-slate-700 bg-slate-900/60 text-slate-200"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div role="group" aria-label="Filter the Store by category" className="flex flex-wrap gap-2">
        {STORE_FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter === option.id}
            data-testid={`store-filter-${option.id}`}
            onClick={() => setFilter(option.id)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              filter === option.id
                ? "border-sky-400 bg-sky-400/15 text-sky-200"
                : "border-slate-700 text-slate-300 hover:border-slate-500"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {status === "loading" && (
        <p data-testid="store-loading" className="text-sm text-slate-400">
          Loading the Store…
        </p>
      )}

      {status === "offline" && (
        <div role="alert" data-testid="store-offline" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
          <p className="flex-1">I can&apos;t reach the Store right now. Is the REVA backend running?</p>
          <button
            type="button"
            data-testid="store-retry"
            onClick={() => void store.refreshStoreState()}
            className="rounded-lg border border-amber-300/60 px-3 py-1.5 font-medium hover:bg-amber-400/20"
          >
            Try again
          </button>
        </div>
      )}

      {status === "ready" && items.length === 0 && (
        <p className="text-sm text-slate-400">Nothing in this category yet.</p>
      )}

      {status === "ready" && items.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const state = cardStateFor(item, store);
            return (
              <StoreCard
                key={item.id}
                item={item}
                state={state}
                coins={coins}
                previewed={previewItems[item.slot] === item.id}
                busy={busy}
                acting={isActingOn(pending, item, state)}
                onPreview={() => store.previewItem(item.id)}
                onBuy={() => askToBuy([item])}
                onWear={() => void wear(item)}
                onRemove={() => void remove(item)}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}

const BADGE_STYLES: Record<StoreItem["badge"], string> = {
  starter: "border-slate-600 text-slate-300",
  rare: "border-sky-400/60 text-sky-200",
  legendary: "border-fuchsia-400/60 text-fuchsia-200",
};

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
    "rounded-lg px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
  const previewButton = (
    <button
      type="button"
      aria-pressed={previewed}
      data-testid={`store-preview-${item.id}`}
      onClick={onPreview}
      className={`${button} border ${
        previewed ? "border-amber-400 bg-amber-400/15 text-amber-200" : "border-slate-600 text-slate-200 hover:border-slate-400"
      }`}
    >
      {previewed ? "Previewing" : "Preview"}
    </button>
  );

  return (
    <li
      data-testid={`store-item-${item.id}`}
      data-state={state}
      className={`flex flex-col gap-3 rounded-2xl border p-3 ${
        state === "worn" ? "border-emerald-400/60 bg-emerald-400/5" : "border-slate-800 bg-slate-900/60"
      }`}
    >
      <div className="h-32 overflow-hidden rounded-xl bg-linear-to-b from-slate-900 to-slate-950">
        <RevaRobot
          wearables={{ [item.slot]: item }}
          autoBlink={false}
          trackPointer={false}
          gaze={{ x: 0, y: 0 }}
          label={`${item.name} on REVA`}
          testId="store-thumb"
          className="mx-auto h-full w-full"
        />
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-slate-100">{item.name}</h3>
          <span data-testid="store-price" className="shrink-0 text-sm font-semibold text-amber-200">
            {plural(item.price, "coin")}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full border border-slate-600 px-2 py-0.5 text-slate-300">{SLOT_LABELS[item.slot]}</span>
          <span className={`rounded-full border px-2 py-0.5 capitalize ${BADGE_STYLES[item.badge] ?? BADGE_STYLES.starter}`}>
            {item.badge}
          </span>
          {state === "worn" && (
            <span className="rounded-full border border-emerald-400/60 px-2 py-0.5 text-emerald-200">Wearing</span>
          )}
          {state === "owned" && (
            <span className="rounded-full border border-slate-500 px-2 py-0.5 text-slate-300">Owned</span>
          )}
        </div>
        <p className="text-sm text-slate-400">{item.description}</p>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {state === "affordable" && (
          <>
            {previewButton}
            <button
              type="button"
              data-testid={`store-buy-${item.id}`}
              disabled={busy}
              onClick={onBuy}
              className={`${button} bg-sky-400 text-slate-950 hover:bg-sky-300`}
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
              className={`${button} bg-slate-700 text-slate-300`}
            >
              Need {plural(coinsNeeded, "more coin")}
            </button>
            <p data-testid={`store-nudge-${item.id}`} className="basis-full text-xs text-slate-400">
              REVA: “Study {studyMinutesFor(coinsNeeded)} minutes and you&apos;ll have it!”
            </p>
          </>
        )}
        {state === "owned" && (
          <button
            type="button"
            data-testid={`store-wear-${item.id}`}
            disabled={busy}
            onClick={onWear}
            className={`${button} bg-emerald-400 text-slate-950 hover:bg-emerald-300`}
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
            className={`${button} border border-slate-500 text-slate-200 hover:border-slate-300`}
          >
            {acting ? "Taking off…" : "Remove"}
          </button>
        )}
      </div>
    </li>
  );
}
