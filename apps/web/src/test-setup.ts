import '@testing-library/jest-dom/vitest';

// Node 25 defines a stub global localStorage when --localstorage-file is unset,
// shadowing jsdom's implementation in Vitest. Provide a clean in-memory shim
// so auth persistence tests behave identically across Node 22 and Node 25.
if (typeof window !== 'undefined' && typeof window.localStorage?.clear !== 'function') {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true });
}
