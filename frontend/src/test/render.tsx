import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/** Minimal React 19 test renderer (no extra dependencies). */
export function render(ui: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(ui));
  return {
    container,
    rerender: (next: ReactNode) => act(() => root.render(next)),
    unmount: () => act(() => root.unmount()),
  };
}
