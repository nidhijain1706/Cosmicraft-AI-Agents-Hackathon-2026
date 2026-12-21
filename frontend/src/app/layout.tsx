import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "REVA · AI Desk Buddy",
  description:
    "REVA is an expressive AI desk buddy for students, with a multi-agent behavior studio.",
};

export const viewport: Viewport = {
  themeColor: "#f3f5fa",
  colorScheme: "light",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`h-full antialiased ${fontVariables}`}>
      <body className="min-h-full bg-[#f3f5fa] font-sans text-[#121a33]">{children}</body>
    </html>
  );
}
