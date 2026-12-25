import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { AppShell } from "@/components/app/AppShell";

export const metadata: Metadata = {
  title: { default: "Today · REBOT", template: "%s · REBOT" },
};

export const viewport: Viewport = {
  themeColor: "#f3f5fa",
  colorScheme: "light",
};

/**
 * Every /app page shares this shell. The pages themselves render nothing:
 * the shell keeps all of them mounted and shows the one in the URL, so state
 * survives navigation. Their files exist for the URLs and titles.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="theme-toybox min-h-dvh">
      <AppShell />
      {children}
    </div>
  );
}
