/**
 * happy-dom here has no `localStorage`. `installMemoryStorage()` gives
 * `window` an in-memory one for a test; call the returned function to remove it.
 */
export function installMemoryStorage(): { store: Map<string, string>; uninstall: () => void } {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  });
  return { store, uninstall: () => Reflect.deleteProperty(window, "localStorage") };
}
