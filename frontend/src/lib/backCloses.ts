import { useEffect, useRef } from "react";

// The history's entries outlive a reload but this counter does not, so each load of the page puts its own mark on its ids:
// otherwise the entry left from before the reload can look like the view's own, and the first Back is ignored.
const load = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let seq = 0;
type Mark = { seamlyLayer?: string } | null;

/** A view over the page (the 3D replay, Face it) closes with the browser's Back, as a phone user expects, instead of
 * leaving the page under it: while `open`, the history has one more entry of the same address. Closing it any other way
 * takes that entry out again, unless the page has moved on since. */
export function useBackCloses(open: boolean, close: () => void): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const id = `${load}-${++seq}`;
    // (a moment later, so that a view opened and shut in the same breath leaves nothing behind)
    let pushed = false;
    const timer = window.setTimeout(() => { pushed = true; window.history.pushState({ seamlyLayer: id }, ""); }, 0);
    const onPop = () => { if (pushed && (window.history.state as Mark)?.seamlyLayer !== id) closeRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onPop);
      if ((window.history.state as Mark)?.seamlyLayer === id) window.history.back();
    };
  }, [open]);
}
