/**
 * The eight Star Match card faces: flat Toy Box space icons, drawn as SVG
 * (no image files, nothing copyrighted). Each is decorative; the card button
 * carries the name for screen readers.
 */

import type { StarIcon } from "@/lib/starMatch";

const INK = "#121a33";

function Planet() {
  return (
    <>
      <circle cx="24" cy="24" r="11" fill="#2350ff" />
      <path d="M13 22c3 3 19 3 22 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="24" cy="25" rx="19" ry="5.5" fill="none" stroke="#ffc83d" strokeWidth="3" transform="rotate(-14 24 25)" />
    </>
  );
}

function Rocket() {
  return (
    <>
      <path d="M24 5c7 6 9 15 6 26h-12c-3-11-1-20 6-26Z" fill="#ff5b3a" />
      <circle cx="24" cy="17" r="4" fill="#fff" stroke={INK} strokeWidth="2" />
      <path d="M18 27l-6 8h7M30 27l6 8h-7" fill="#2350ff" />
      <path d="M20 33h8l-4 10Z" fill="#ffc83d" />
    </>
  );
}

function Star() {
  return (
    <path
      d="M24 5l5.6 11.7 12.9 1.7-9.4 8.9 2.4 12.8L24 33.9l-11.5 6.2 2.4-12.8-9.4-8.9 12.9-1.7Z"
      fill="#ffc83d"
      stroke={INK}
      strokeWidth="2"
      strokeLinejoin="round"
    />
  );
}

function Moon() {
  return (
    <>
      <path d="M31 7a17 17 0 1 0 10 27A14 14 0 0 1 31 7Z" fill="#c9cfe2" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <circle cx="20" cy="22" r="2.5" fill="#9aa3bd" />
      <circle cx="25" cy="33" r="3.2" fill="#9aa3bd" />
    </>
  );
}

function Alien() {
  return (
    <>
      <path d="M24 8c9 0 14 6 14 13 0 9-8 19-14 19S10 30 10 21c0-7 5-13 14-13Z" fill="#2fcb8a" />
      <ellipse cx="18" cy="22" rx="4" ry="5.5" fill={INK} transform="rotate(-20 18 22)" />
      <ellipse cx="30" cy="22" rx="4" ry="5.5" fill={INK} transform="rotate(20 30 22)" />
      <path d="M21 32q3 2 6 0" stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  );
}

function Comet() {
  return (
    <>
      <path d="M8 8l18 14M6 18l18 8M16 6l12 14" stroke="#ff8f6b" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="31" cy="30" r="9" fill="#ffc83d" stroke={INK} strokeWidth="2" />
    </>
  );
}

function Satellite() {
  return (
    <>
      <rect x="4" y="18" width="12" height="12" rx="1.5" fill="#2350ff" />
      <rect x="32" y="18" width="12" height="12" rx="1.5" fill="#2350ff" />
      <path d="M16 24h16" stroke={INK} strokeWidth="2" />
      <rect x="18" y="16" width="12" height="16" rx="3" fill="#c9cfe2" stroke={INK} strokeWidth="2" />
      <path d="M24 16V9" stroke={INK} strokeWidth="2" />
      <circle cx="24" cy="8" r="2.5" fill="#ff5b3a" />
    </>
  );
}

function Telescope() {
  return (
    <>
      <rect x="8" y="14" width="28" height="9" rx="3" fill="#ff5b3a" transform="rotate(-24 22 18)" />
      <rect x="34" y="6" width="7" height="12" rx="2" fill="#ffc83d" transform="rotate(-24 37 12)" />
      <path d="M22 26l-7 16M22 26l7 16M22 26v16" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
    </>
  );
}

const ICONS: Record<StarIcon, () => React.JSX.Element> = {
  planet: Planet,
  rocket: Rocket,
  star: Star,
  moon: Moon,
  alien: Alien,
  comet: Comet,
  satellite: Satellite,
  telescope: Telescope,
};

export function SpaceIcon({ icon, className = "" }: { icon: StarIcon; className?: string }) {
  const Icon = ICONS[icon];
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className} data-icon={icon}>
      <Icon />
    </svg>
  );
}
