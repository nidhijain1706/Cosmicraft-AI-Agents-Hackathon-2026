"use client";

/**
 * Connects `AppWorkspace` to the Next router: the URL picks the page, and
 * nav links push the new URL. `RebotSessionProvider` mounts here, once, in
 * the /app layout, so the conversation, timer and wallet survive navigation.
 */

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";

import { RebotSessionProvider } from "@/components/RebotSession";
import { AppWorkspace } from "@/components/app/AppWorkspace";
import { APP_VIEWS, hrefForView, viewForPath, type AppViewId } from "@/components/app/appViews";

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
  // The nav links are plain <a>s (pages stay mounted, so a click only swaps
  // the URL), which Next doesn't prefetch: do it, so switching pages is quick.
  useEffect(() => {
    for (const view of APP_VIEWS) router.prefetch(view.href);
  }, [router]);
  return (
    <RebotSessionProvider>
      <AppWorkspace active={viewForPath(pathname)} onNavigate={navigate} />
    </RebotSessionProvider>
  );
}
