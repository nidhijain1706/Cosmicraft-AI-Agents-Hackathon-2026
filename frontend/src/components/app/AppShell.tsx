"use client";

/**
 * Connects `AppWorkspace` to the Next router: the URL picks the page, and
 * nav links push the new URL. `RevaSessionProvider` mounts here, once, in
 * the /app layout, so the conversation, timer and wallet survive navigation.
 */

import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";

import { RevaSessionProvider } from "@/components/RevaSession";
import { AppWorkspace } from "@/components/app/AppWorkspace";
import { hrefForView, viewForPath, type AppViewId } from "@/components/app/appViews";

export function AppShell() {
  const pathname = usePathname();
  const router = useRouter();
  const navigate = useCallback(
    (view: AppViewId) => {
      const href = hrefForView(view);
      if (href !== pathname) router.push(href, { scroll: false });
    },
    [pathname, router],
  );
  return (
    <RevaSessionProvider>
      <AppWorkspace active={viewForPath(pathname)} onNavigate={navigate} />
    </RevaSessionProvider>
  );
}
