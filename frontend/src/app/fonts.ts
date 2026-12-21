/**
 * Self-hosted Google fonts (next/font downloads them at build time, so the
 * browser never calls Google). Each exposes a CSS variable that the scoped
 * themes in globals.css pick up:
 *   landing (.theme-desk):  Gabarito display, Figtree UI
 *   app (.theme-toybox):    Bricolage Grotesque display, Instrument Sans UI
 */

import {
  Bricolage_Grotesque,
  Figtree,
  Gabarito,
  Instrument_Sans,
} from "next/font/google";

export const gabarito = Gabarito({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-gabarito",
  display: "swap",
});

export const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-figtree",
  display: "swap",
});

export const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: "variable",
  axes: ["opsz"],
  variable: "--font-bricolage",
  display: "swap",
});

export const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-instrument",
  display: "swap",
});

export const fontVariables = [gabarito, figtree, bricolage, instrumentSans]
  .map((font) => font.variable)
  .join(" ");
