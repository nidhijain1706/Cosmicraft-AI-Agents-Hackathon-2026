import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "REBOT · AI Desk Buddy",
  description:
    "REBOT is an expressive AI desk buddy for students, built from a team of AI agents.",
};

export const viewport: Viewport = {
  themeColor: "#f3f5fa",
  colorScheme: "light",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`h-full antialiased ${fontVariables}`}>
      {/* Browser extensions (Grammarly, translators, password managers) add attributes to <body>
          before React hydrates; this only silences that one element's attribute mismatch. */}
      <body suppressHydrationWarning className="min-h-full bg-[#f3f5fa] font-sans text-[#121a33]">
        {children}
      </body>
    </html>
  );
}
