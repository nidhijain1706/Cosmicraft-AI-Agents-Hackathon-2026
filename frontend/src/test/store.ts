/**
 * Store fixtures for tests: a catalog mirroring `backend/app/economy_config.py`
 * and helpers to build wallet responses.
 */

import type { EquippedItems, StoreCatalogResponse, StoreItem, StoreStateResponse } from "@/types/rebot";

export const CATALOG_ITEMS: StoreItem[] = [
  { id: "face_focus_glasses", name: "Cyber Focus Glasses", description: "Round study glasses.", category: "accessories", slot: "face", price: 40, asset_key: "focus_glasses", color_hex: null, badge: "starter" },
  { id: "face_star_visor", name: "Star Visor", description: "A shiny visor.", category: "accessories", slot: "face", price: 50, asset_key: "star_visor", color_hex: null, badge: "starter" },
  { id: "color_nebula_violet", name: "Nebula Violet Theme", description: "A violet glow.", category: "colors", slot: "color", price: 60, asset_key: "nebula_violet", color_hex: "#A78BFA", badge: "starter" },
  { id: "color_emerald_glow", name: "Emerald Glow Theme", description: "A green glow.", category: "colors", slot: "color", price: 80, asset_key: "emerald_glow", color_hex: "#34D399", badge: "starter" },
  { id: "helm_scholar_beanie", name: "Scholar Beanie", description: "A cozy beanie.", category: "helmets", slot: "head", price: 90, asset_key: "scholar_beanie", color_hex: null, badge: "starter" },
  { id: "helm_star", name: "Star Helmet", description: "A space helmet.", category: "helmets", slot: "head", price: 120, asset_key: "star_helmet", color_hex: null, badge: "rare" },
  { id: "world_desk_plant", name: "Cozy Desk Plant", description: "A little plant.", category: "world", slot: "world", price: 150, asset_key: "desk_plant", color_hex: null, badge: "starter" },
  { id: "back_study_jetpack", name: "Study Jetpack", description: "Twin canisters.", category: "accessories", slot: "back", price: 200, asset_key: "study_jetpack", color_hex: null, badge: "rare" },
  { id: "body_scholar_jacket", name: "Scholar Jacket", description: "A smart jacket.", category: "outfits", slot: "body", price: 240, asset_key: "scholar_jacket", color_hex: null, badge: "rare" },
  { id: "body_galaxy_suit", name: "Galaxy Suit", description: "A starry suit.", category: "outfits", slot: "body", price: 600, asset_key: "galaxy_suit", color_hex: null, badge: "legendary" },
  { id: "world_aura_observatory", name: "Aura Observatory", description: "A starry backdrop.", category: "world", slot: "world", price: 600, asset_key: "aura_observatory", color_hex: null, badge: "legendary" },
];

export const CATALOG: StoreCatalogResponse = {
  items: CATALOG_ITEMS,
  categories: ["helmets", "outfits", "accessories", "colors", "world"],
  slots: ["head", "face", "back", "body", "color", "world"],
};

export const itemFixture = (id: string): StoreItem => {
  const item = CATALOG_ITEMS.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`No catalog fixture ${id}`);
  return item;
};

export function storeState(
  overrides: { coins?: number; owned?: string[]; equipped?: Partial<EquippedItems>; customColor?: string | null } = {},
): StoreStateResponse {
  return {
    session_id: "student_default",
    coins: overrides.coins ?? 0,
    owned_items: overrides.owned ?? [],
    equipped_items: {
      world: null,
      back: null,
      body: null,
      hand: null,
      color: null,
      face: null,
      head: null,
      ...overrides.equipped,
    },
    custom_color_hex: overrides.customColor ?? null,
  };
}

/** A themed set and the Paint Studio, on top of `CATALOG`, for the newer Wardrobe features. */
export const THEMED_ITEMS: StoreItem[] = [
  { id: "color_custom", name: "Paint Studio", description: "Any colour.", category: "colors", slot: "color", price: 120, asset_key: "custom", color_hex: null, badge: "rare", customizable: true },
  { id: "helm_cricket", name: "Cricket Helmet", description: "A batting helmet.", category: "helmets", slot: "head", price: 110, asset_key: "cricket", color_hex: null, badge: "starter", theme: "cricket" },
  { id: "body_cricket_whites", name: "Cricket Whites", description: "Classic whites.", category: "outfits", slot: "body", price: 150, asset_key: "cricket_whites", color_hex: null, badge: "starter", theme: "cricket" },
  { id: "hand_cricket_bat", name: "Cricket Bat", description: "A willow bat.", category: "accessories", slot: "hand", price: 80, asset_key: "cricket_bat", color_hex: null, badge: "starter", theme: "cricket" },
  { id: "hand_magic_wand", name: "Magic Wand", description: "A wand.", category: "accessories", slot: "hand", price: 90, asset_key: "magic_wand", color_hex: null, badge: "starter", theme: "wizard" },
];

export const THEMED_CATALOG: StoreCatalogResponse = {
  items: [...CATALOG_ITEMS.map((item) => ({ ...item, theme: item.id === "helm_star" ? "space" : null })), ...THEMED_ITEMS],
  categories: CATALOG.categories,
  slots: ["head", "face", "back", "body", "hand", "color", "world"],
  themes: [
    { id: "cricket", name: "Cricket", description: "Padded up and ready to bat.", accent_hex: "#1E3A8A" },
    { id: "space", name: "Space", description: "Go for launch.", accent_hex: "#4338CA" },
    { id: "wizard", name: "Wizard", description: "A little magic.", accent_hex: "#6D28D9" },
  ],
};
