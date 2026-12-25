import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A browser history small enough to test with, and effects that run at once.
let entries: unknown[];
let at: number;
let pops: Set<() => void>;
let cleanup: (() => void) | undefined;
const back = () => { at--; pops.forEach((f) => f()); };

beforeEach(() => {
  vi.useFakeTimers();
  entries = [null]; at = 0; pops = new Set(); cleanup = undefined;
  vi.stubGlobal("window", {
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
    addEventListener: (_: string, f: () => void) => pops.add(f),
    removeEventListener: (_: string, f: () => void) => pops.delete(f),
    history: {
      get state() { return entries[at]; },
      pushState: (s: unknown) => { entries = [...entries.slice(0, at + 1), s]; at++; },
      back,
    },
  });
  vi.doMock("react", () => ({
    useRef: (v: unknown) => ({ current: v }),
    useEffect: (f: () => (() => void) | undefined) => { cleanup = f(); },
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock("react"); vi.resetModules(); });

/** Loads the page afresh (its counter starts again; the history stays) and opens a view. */
async function loadAndOpen() {
  vi.resetModules();
  pops.clear();
  const { useBackCloses } = await import("../src/lib/backCloses");
  const close = vi.fn();
  useBackCloses(true, close);
  vi.runAllTimers();
  return close;
}

it("the first Back closes the view, also after the page was reloaded with a view open", async () => {
  const before = await loadAndOpen();
  expect(at).toBe(1);
  const after = await loadAndOpen();
  expect(at).toBe(2);
  back();
  expect(after).toHaveBeenCalledTimes(1);
  expect(before).not.toHaveBeenCalled();
});

it("closing the view another way takes its own entry out and no more", async () => {
  await loadAndOpen();
  await loadAndOpen();
  cleanup!();
  expect(at).toBe(1);
});
