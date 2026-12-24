import { afterEach, vi } from "vitest";

// Tell React this is a test environment, so `act()` works without warnings.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  // Saved settings (Voice, Mute...) must not leak into the next test. Whether
  // tests get a working localStorage depends on the Node version (CI runs 20).
  try {
    window.localStorage?.clear();
  } catch {
    // No usable storage here: nothing to clear.
  }
});
