/**
 * Store items drawn on REVA (docs/API_CONTRACTS.md §9.1).
 *
 * Every drawing uses `RevaRobot`'s own coordinate space (viewBox
 * "-28 0 456 460", character centered on x = 200), so any combination lines
 * up at every size and moves with REVA's head tilt and breathing. Each slot
 * is drawn at its own depth inside the robot:
 *
 *   world (backdrop) < aura < back < torso < color tint < body
 *   < head, hair, headphones < color tint < face < head
 *
 * Drawings are looked up by the catalog's `asset_key`. A key with no drawing
 * (say, an item added to the backend later) draws nothing instead of failing.
 * `color` items have one generic drawing that tints REVA with `color_hex`.
 */

import type { ReactElement } from "react";

import type { StoreItem, WearableSlot } from "@/types/reva";

/** The part of a Store item the robot needs in order to draw it. */
export type WearableArt = Pick<StoreItem, "asset_key" | "color_hex">;
export type RobotWearables = Partial<Record<WearableSlot, WearableArt>>;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const SHELL_EDGE = "#A8B5C6";

// ---------------------------------------------------------------------------
// head
// ---------------------------------------------------------------------------

function ScholarBeanie() {
  const earTip = (
    <path d="M100,72 Q96,44 103,30 Q134,40 156,60 Z" fill="#F1F5F9" stroke={SHELL_EDGE} strokeWidth="2" />
  );
  return (
    <g>
      <path
        d="M84,152 C80,80 136,36 200,36 C264,36 320,80 316,152 Z"
        fill="#C2410C"
        stroke="#7C2D12"
        strokeWidth="2"
      />
      {/* Knit ribs. */}
      <g stroke="#9A3412" strokeWidth="3" strokeLinecap="round" opacity="0.55">
        <path d="M140,58 C124,82 116,112 114,146" fill="none" />
        <path d="M170,44 C162,74 158,108 158,146" fill="none" />
        <path d="M200,38 V146" fill="none" />
        <path d="M230,44 C238,74 242,108 242,146" fill="none" />
        <path d="M260,58 C276,82 284,112 286,146" fill="none" />
      </g>
      {/* Folded brim. */}
      <path d="M80,148 Q200,168 320,148 L322,178 Q200,200 78,178 Z" fill="#9A3412" stroke="#7C2D12" strokeWidth="2" />
      <path d="M96,164 Q200,182 304,164" fill="none" stroke="#FDBA74" strokeWidth="2" strokeDasharray="6 6" />
      {/* The cat ears poke out through the cutouts. */}
      {earTip}
      <g transform="matrix(-1 0 0 1 400 0)">{earTip}</g>
    </g>
  );
}

function StarHelmet() {
  return (
    <g>
      {/* Glass visor bubble around the face. */}
      <ellipse
        cx="200"
        cy="192"
        rx="132"
        ry="124"
        fill="currentColor"
        fillOpacity="0.07"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="3"
      />
      {/* Shell. */}
      <path
        d="M70,180 C64,88 128,28 200,28 C272,28 336,88 330,180 L310,180 C310,108 262,64 200,64 C138,64 90,108 90,180 Z"
        fill="#E2E8F0"
        stroke="#94A3B8"
        strokeWidth="2"
      />
      <path d="M96,120 C118,78 156,56 200,54" fill="none" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
      {/* Glowing cosmic crest. */}
      <path
        d="M200,4 L207,20 L224,21 L211,32 L215,49 L200,40 L185,49 L189,32 L176,21 L193,20 Z"
        fill="#FACC15"
        stroke="#CA8A04"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="200" cy="28" r="22" fill="#FACC15" fillOpacity="0.18" />
    </g>
  );
}

// ---------------------------------------------------------------------------
// face
// ---------------------------------------------------------------------------

function FocusGlasses() {
  const lens = (x: number) => (
    <>
      <rect x={x - 32} y="188" width="64" height="42" rx="14" fill="#38BDF8" fillOpacity="0.12" />
      <rect x={x - 32} y="188" width="64" height="42" rx="14" fill="none" stroke="#1E293B" strokeWidth="4" />
      <rect
        x={x - 28}
        y="192"
        width="56"
        height="34"
        rx="11"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.8"
        strokeWidth="1.5"
      />
    </>
  );
  return (
    <g>
      {lens(155)}
      {lens(245)}
      <path d="M187,204 Q200,196 213,204" fill="none" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
      <path d="M123,200 L104,194 M277,200 L296,194" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
    </g>
  );
}

function StarVisor() {
  return (
    <g>
      <path
        d="M106,186 Q200,168 294,186 L294,228 Q200,244 106,228 Z"
        fill="#22D3EE"
        fillOpacity="0.32"
        stroke="#A5F3FC"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path d="M118,192 Q200,178 282,192" fill="none" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="2.5" />
      <path
        d="M270,180 L273,190 L283,193 L273,196 L270,206 L267,196 L257,193 L267,190 Z"
        fill="#FFFFFF"
        fillOpacity="0.9"
      />
    </g>
  );
}

// ---------------------------------------------------------------------------
// back
// ---------------------------------------------------------------------------

function StudyJetpack() {
  const canister = (
    <g>
      <rect x="34" y="244" width="54" height="156" rx="22" fill="#FB923C" stroke="#C2410C" strokeWidth="2" />
      <rect x="34" y="282" width="54" height="10" fill="#C2410C" opacity="0.6" />
      <rect x="34" y="340" width="54" height="10" fill="#C2410C" opacity="0.6" />
      <rect x="44" y="232" width="34" height="18" rx="6" fill="#475569" />
      <circle cx="61" cy="238" r="5" fill="currentColor" />
    </g>
  );
  return (
    <g>
      <rect x="80" y="300" width="240" height="18" rx="9" fill="#475569" />
      {canister}
      <g transform="matrix(-1 0 0 1 400 0)">{canister}</g>
    </g>
  );
}

// ---------------------------------------------------------------------------
// body
// ---------------------------------------------------------------------------

function ScholarJacket() {
  const panel = (
    <g>
      <path
        d="M36,520 V480 C32,436 50,400 92,388 C120,380 142,364 162,340 L192,398 L176,520 Z"
        fill="#1E3A8A"
        stroke="#172554"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Gold lapel trim and sleeve stripe. */}
      <path d="M162,340 L192,398 L176,520" fill="none" stroke="#FBBF24" strokeWidth="4" strokeLinejoin="round" />
      <path d="M48,474 C52,442 66,418 92,404" fill="none" stroke="#FBBF24" strokeWidth="5" strokeLinecap="round" />
    </g>
  );
  return (
    <g>
      {panel}
      <g transform="matrix(-1 0 0 1 400 0)">{panel}</g>
      {/* Embroidered crest. */}
      <path
        d="M126,432 L131,442 L142,443 L134,451 L136,462 L126,456 L116,462 L118,451 L110,443 L121,442 Z"
        fill="#FBBF24"
      />
    </g>
  );
}

function GalaxySuit() {
  const stars: Array<[number, number, number]> = [
    [86, 430, 2.2],
    [122, 472, 1.6],
    [150, 404, 1.8],
    [252, 412, 2],
    [282, 466, 1.6],
    [318, 432, 2.2],
    [176, 488, 1.4],
    [226, 494, 1.8],
  ];
  return (
    <g>
      <path
        d="M36,520 V480 C32,436 50,400 92,388 C122,380 142,360 162,340 Q200,362 238,340 C258,360 278,380 308,388 C350,400 368,436 364,480 V520 Z"
        fill="#1E1B4B"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="2.5"
      />
      <path
        d="M118,520 C120,440 150,384 200,380 C250,384 280,440 282,520"
        fill="none"
        stroke="#A78BFA"
        strokeOpacity="0.6"
        strokeWidth="3"
      />
      {stars.map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#FFFFFF" fillOpacity="0.85" />
      ))}
      {/* Glowing core. */}
      <path d="M200,396 L214,414 L200,432 L186,414 Z" fill="currentColor" stroke="#FFFFFF" strokeWidth="1.5" />
    </g>
  );
}

// ---------------------------------------------------------------------------
// world (backdrop, outside the moving body)
// ---------------------------------------------------------------------------

function DeskPlant() {
  return (
    <g>
      {/* Succulent leaves. */}
      <g fill="#22C55E" stroke="#15803D" strokeWidth="1.5">
        <ellipse cx="0" cy="378" rx="11" ry="30" transform="rotate(-28 0 378)" />
        <ellipse cx="22" cy="376" rx="11" ry="30" transform="rotate(26 22 376)" />
        <ellipse cx="11" cy="368" rx="11" ry="34" />
      </g>
      <ellipse cx="11" cy="398" rx="30" ry="8" fill="#16A34A" />
      {/* Pot. */}
      <rect x="-26" y="402" width="74" height="14" rx="4" fill="#C2410C" />
      <path d="M-20,416 H42 L34,460 H-12 Z" fill="#B45309" />
    </g>
  );
}

function AuraObservatory() {
  const stars: Array<[number, number, number]> = [
    [-6, 40, 1.8],
    [30, 110, 1.4],
    [62, 24, 2],
    [-14, 190, 1.6],
    [26, 262, 1.4],
    [340, 150, 1.6],
    [392, 210, 2],
    [404, 120, 1.4],
    [376, 286, 1.6],
    [120, 12, 1.4],
    [286, 10, 1.6],
    [410, 330, 1.4],
  ];
  return (
    <g>
      {stars.map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#E0F2FE" fillOpacity="0.8" />
      ))}
      {/* Ringed planet. */}
      <circle cx="362" cy="62" r="22" fill="#818CF8" fillOpacity="0.85" />
      <ellipse
        cx="362"
        cy="62"
        rx="36"
        ry="9"
        fill="none"
        stroke="#C7D2FE"
        strokeWidth="2.5"
        transform="rotate(-18 362 62)"
      />
      {/* Warm desk lamp. */}
      <circle cx="372" cy="380" r="44" fill="#FDE68A" fillOpacity="0.16" />
      <path d="M392,460 L392,396 L364,368" fill="none" stroke="#64748B" strokeWidth="5" strokeLinecap="round" />
      <path d="M342,352 L378,346 L370,378 Z" fill="#F59E0B" stroke="#B45309" strokeWidth="1.5" />
      <rect x="370" y="452" width="44" height="8" rx="3" fill="#475569" />
    </g>
  );
}

// ---------------------------------------------------------------------------
// color (tints REVA's shell and headphone cups)
// ---------------------------------------------------------------------------

const CHEST_SHELL =
  "M110,520 V480 C108,410 124,366 162,340 Q200,360 238,340 C276,366 292,410 290,480 V520 Z";
const SHOULDER_PAD = "M40,520 V480 C36,436 52,402 92,390 C116,383 134,394 138,414 L141,520 Z";

function ColorTintBody({ color }: { color: string }) {
  return (
    <g fill={color} fillOpacity="0.34">
      <path d={CHEST_SHELL} />
      <path d={SHOULDER_PAD} />
      <path d={SHOULDER_PAD} transform="matrix(-1 0 0 1 400 0)" />
    </g>
  );
}

function ColorTintHead({ color }: { color: string }) {
  const cup = <rect x="60" y="158" width="40" height="90" rx="18" />;
  return (
    <g fill={color} fillOpacity="0.45">
      {cup}
      <g transform="matrix(-1 0 0 1 400 0)">{cup}</g>
    </g>
  );
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** Drawings by `asset_key`, for every slot except `color`. */
const DRAWINGS: Record<string, () => ReactElement> = {
  scholar_beanie: ScholarBeanie,
  star_helmet: StarHelmet,
  focus_glasses: FocusGlasses,
  star_visor: StarVisor,
  study_jetpack: StudyJetpack,
  scholar_jacket: ScholarJacket,
  galaxy_suit: GalaxySuit,
  desk_plant: DeskPlant,
  aura_observatory: AuraObservatory,
};

/** Whether `art` has a drawing (color themes need a valid `color_hex`). */
export function hasWearableArt(slot: WearableSlot, art: WearableArt | undefined): boolean {
  if (!art) return false;
  if (slot === "color") return HEX_COLOR.test(art.color_hex ?? "");
  return Object.hasOwn(DRAWINGS, art.asset_key);
}

/**
 * One slot's drawing at one depth. `color` has two depths: `"body"` (shell)
 * and `"head"` (headphone cups); every other slot has one.
 */
export function WearableLayer({
  slot,
  art,
  part,
}: {
  slot: WearableSlot;
  art: WearableArt | undefined;
  part?: "body" | "head";
}) {
  if (!art || !hasWearableArt(slot, art)) return null;
  let drawing: ReactElement;
  if (slot === "color") {
    const color = art.color_hex as string;
    drawing = part === "head" ? <ColorTintHead color={color} /> : <ColorTintBody color={color} />;
  } else {
    // Plain drawings without hooks, so calling them directly is safe.
    drawing = DRAWINGS[art.asset_key]();
  }
  return (
    <g
      data-part={slot === "color" ? `wear-color-${part ?? "body"}` : `wear-${slot}`}
      data-item={art.asset_key}
      pointerEvents="none"
    >
      {drawing}
    </g>
  );
}
