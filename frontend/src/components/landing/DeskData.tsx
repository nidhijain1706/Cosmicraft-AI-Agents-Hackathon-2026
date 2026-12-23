"use client";

/**
 * Loads the student's desk facts (`GET /v1/desk`) once the landing page is
 * in the browser, and hands them to the SVG stills and the 3D desk. The
 * server render, a slow backend and an offline one all show the neutral
 * placeholders, never an example student.
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { getDesk } from "@/lib/api";
import { localDay } from "@/lib/useStreaks";

import { DESK_PLACEHOLDERS, deskFactsFrom, type DeskFacts } from "./deskFacts";

const DeskFactsContext = createContext<DeskFacts>(DESK_PLACEHOLDERS);

export function DeskDataProvider({ children }: { children: ReactNode }) {
  const [facts, setFacts] = useState<DeskFacts>(DESK_PLACEHOLDERS);

  useEffect(() => {
    const controller = new AbortController();
    getDesk(undefined, localDay(), controller.signal)
      .then((desk) => setFacts(deskFactsFrom(desk)))
      .catch(() => {
        // Offline or aborted: the placeholders stay.
      });
    return () => controller.abort();
  }, []);

  return <DeskFactsProvider facts={facts}>{children}</DeskFactsProvider>;
}

/** Hand the desk a given set of facts (the loader above, or a test). */
export function DeskFactsProvider({ facts, children }: { facts: DeskFacts; children: ReactNode }) {
  return <DeskFactsContext.Provider value={facts}>{children}</DeskFactsContext.Provider>;
}

/** The desk's text: the student's facts once loaded, the placeholders until then. */
export function useDeskFacts(): DeskFacts {
  return useContext(DeskFactsContext);
}
