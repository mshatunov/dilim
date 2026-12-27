import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { i18n } from "../domain/i18n";

// jsdom does not expose `localStorage` in this toolchain (Node 26) — provide a
// minimal in-memory Storage so the persistence tests run. Guarded, so it's a
// no-op if the environment ever supplies a real one.
if (typeof globalThis.localStorage === "undefined") {
  const store = new Map<string, string>();
  const ls = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
  };
  Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true });
}

// Reset the communication-language singleton before every test so a test that
// mounts the app in Russian can't leak into a later provider-less component test.
beforeEach(() => {
  i18n.lang = "en";
});
