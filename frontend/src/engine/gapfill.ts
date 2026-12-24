/** Frames the video skipped (variable frame rate: some phones and messaging apps), put back for the timing only.
 *
 * The key moments are found from how the joints move from one frame to the next, and every window they use is counted
 * in frames. Where the video skipped frames a foot that has landed still looks as if it moves and the windows are
 * longer than meant: with every second frame gone over the delivery both foot landings came out 90 to 165 ms early.
 * The repair: the moments are looked for on a copy of the per-frame series in which each missing frame is put back,
 * on the straight line between its two neighbours; each moment found is then moved to the nearest frame the video
 * really has, and everything that is measured is measured on the real frames only. A put-back frame is never drawn,
 * measured or shown.
 *
 * A clip with even timing has no map (`gapMap` returns null) and nothing here touches it. */

/** `on`: the repair is used. With it on, evenly timed clips are unchanged bit for bit, and on stored clips with frames
 * removed the landings come back from 31 to 330 ms out to 4 to 46 ms (364 of 411 cases better, 32 the same). 15 were
 * worse, two of them badly (the wrong arm on 30 fps clips thinned to 10 fps across the whole delivery, where without it
 * the landings are a third of a second early); the arm or view changed less often with it than without in three of the
 * four ways frames were removed. Readings at the landings stay estimates on such clips (metrics GATES.gappy).
 * `step`: a step this many usual steps long, or longer, has frames missing. `max`: the most steps one gap is split
 * into (a longer pause is a cut, not skipped frames). `mendSpan`: see `closeInTime`. */
export const GAPFILL = { on: true, step: 1.5, max: 12, mendSpan: 0.08 };

export type EventName = "bfc" | "ffc" | "uah" | "br" | "ft";
const ORDER: EventName[] = ["bfc", "ffc", "uah", "br", "ft"];

export interface GapMap {
  /** real frames in the analysed window */
  n: number;
  /** frames of the gap-filled copy */
  len: number;
  /** each frame of the copy: the real frame before it, the real frame after it, and how far between (0 = it is real frame `a`) */
  src: [number, number, number][];
  /** each real frame's place in the copy */
  at: number[];
  /** frames put back */
  putBack: number;
}

/** The usual step between frames: the middle one of the whole clip (as video.ts reads the frame rate, and as
 * metrics.droppedFrames counts). Null when the clip is too short to say. */
export function usualStep(ts: number[]): number | null {
  const steps: number[] = [];
  for (let i = 1; i < ts.length; i++) if (Number.isFinite(ts[i] - ts[i - 1]) && ts[i] > ts[i - 1]) steps.push(ts[i] - ts[i - 1]);
  if (steps.length < 4) return null;
  return steps.sort((x, y) => x - y)[steps.length >> 1];
}

/** The map between the analysed frames `f0` to `f1 - 1` of a clip with frame times `ts` and their gap-filled copy.
 * Null when no step inside those frames is `step` usual steps or more: the clip is evenly timed and is left alone. */
export function gapMap(ts: number[], f0: number, f1: number, step: number = GAPFILL.step, max: number = GAPFILL.max): GapMap | null {
  const usual = usualStep(ts);
  const n = Math.min(f1, ts.length) - f0;
  if (usual === null || !(usual > 0) || n < 2 || f0 < 0) return null;
  const src: [number, number, number][] = [], at: number[] = [];
  let putBack = 0;
  for (let i = 0; i < n; i++) {
    at.push(src.length);
    src.push([i, i, 0]);
    if (i + 1 >= n) break;
    const d = ts[f0 + i + 1] - ts[f0 + i];
    if (!Number.isFinite(d) || d < step * usual) continue;
    const g = Math.max(2, Math.min(max, Math.round(d / usual)));
    for (let q = 1; q < g; q++) { src.push([i, i + 1, q / g]); putBack++; }
  }
  return putBack ? { n, len: src.length, src, at, putBack } : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lerp(a: any, b: any, u: number): any {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === "number") return a + (b - a) * u;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (a as any[]).map((x, j) => lerp(x, b[j], u));
}

/** A per-frame series (numbers, or arrays of numbers to any depth) with the missing frames put back, each on the
 * straight line between its neighbours. The real frames are the same objects as in `s`, not copies. */
export function fillSeries<S>(g: GapMap, s: S[]): S[] {
  return g.src.map(([a, b, u]) => (u ? lerp(s[a], s[b], u) as S : s[a]));
}

/** A real frame's place in the copy. A frame number before the first or after the last frame (a window that runs
 * off the clip) keeps its distance from that end. */
export function toFilled(g: GapMap, i: number): number {
  if (i < 0) return i;
  if (i > g.n - 1) return g.at[g.n - 1] + (i - (g.n - 1));
  return g.at[i];
}

/** The real frame nearest in time to a frame of the copy: a put-back frame goes to the nearer of its two real
 * neighbours, and to the earlier one when it is exactly half-way. Outside the copy, the first or last real frame. */
export function toReal(g: GapMap, i: number): number {
  const [a, b, u] = g.src[Math.max(0, Math.min(g.len - 1, i))];
  return u > 0.5 ? b : a;
}

/** Key moments found on the copy, as real frames.
 *
 * Each goes to its nearest real frame (`toReal`). Null stays null. A moment named in `fixed` (the user placed it) was
 * a real frame going in and comes back as that same frame, whatever else happens.
 *
 * Two moments that were on different frames of the copy can land on the same real frame (both inside one gap, or one
 * inside a gap and the other on its edge). They are then told apart again where a real frame is free for it: the one
 * that is not fixed and loses least by going to its other neighbour is moved there, provided that does not put it on,
 * or past, the moment on its other side. Where no real frame is free they stay together: there is one frame, and
 * both happened nearest to it. Moments are never put in a different order from the one they were found in.
 *
 * `apart`: pairs the rest of the app needs on different frames, the first before the second (back foot before front
 * foot, front foot before release...). Where such a pair, found apart, is still on one frame after the above (the real
 * frames there are further apart than the two moments were), the earlier one goes one real frame back; if it is the
 * release or the user's, the later one goes one frame on. That frame is not the nearest to where the moment was found,
 * so its name is added to `forced` for the caller to mark it as unsure. With no frame to go to they stay together. */
export function momentsToReal(g: GapMap, m: Partial<Record<EventName, number | null>>, fixed: readonly string[] = [],
  apart: readonly (readonly [EventName, EventName])[] = [], forced: EventName[] = []): Partial<Record<EventName, number | null>> {
  const out: Partial<Record<EventName, number | null>> = {};
  const clampF = (i: number) => Math.max(0, Math.min(g.len - 1, Math.trunc(i)));
  const keys: EventName[] = [];
  for (const k of ORDER) {
    const v = m[k];
    if (v === undefined) continue;
    if (v === null || !Number.isFinite(v)) { out[k] = null; continue; }
    out[k] = toReal(g, clampF(v));
    keys.push(k);
  }
  // in the order found (moments on the same frame of the copy keep their usual order)
  const fi = (k: EventName) => clampF(m[k] as number);
  keys.sort((x, y) => fi(x) - fi(y) || ORDER.indexOf(x) - ORDER.indexOf(y));
  // the other real neighbour of a put-back frame and what going there costs (as a share of the gap); null when it has none
  const other = (k: EventName): [number, number] | null => {
    if (fixed.includes(k)) return null;
    const [a, b, u] = g.src[fi(k)];
    if (!u) return null;
    return [out[k] === a ? b : a, Math.abs(1 - 2 * u)];
  };
  // would moving `k` (the q-th in order) to real frame `r` keep it strictly apart from, and in order with, its neighbours?
  const free = (q: number, r: number): boolean => {
    for (const d of [-1, 1]) {
      const o = keys[q + d];
      if (o === undefined) continue;
      const ro = out[o] as number;
      if (fi(o) === fi(keys[q])) { if (ro !== r) return false; continue; }   // found on the same frame: they stay together
      if (d < 0 ? ro >= r : ro <= r) return false;
    }
    return true;
  };
  for (let pass = 0; pass < keys.length; pass++) {
    let moved = false;
    for (let q = 0; q + 1 < keys.length; q++) {
      const x = keys[q], y = keys[q + 1];
      if (fi(x) === fi(y) || out[x] !== out[y]) continue;
      // (the earlier one can only go earlier, the later one later)
      const ox = other(x), oy = other(y);
      const cx = ox && ox[0] < (out[x] as number) && free(q, ox[0]) ? ox : null;
      const cy = oy && oy[0] > (out[y] as number) && free(q + 1, oy[0]) ? oy : null;
      if (!cx && !cy) continue;
      if (cx && (!cy || cx[1] < cy[1])) out[x] = cx[0]; else out[y] = cy![0];
      moved = true;
    }
    if (!moved) break;
  }
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const [x, y] of apart) {
      const rx = out[x], ry = out[y];
      if (rx === null || rx === undefined || ry === null || ry === undefined || rx < ry || fi(x) >= fi(y)) continue;
      const k = !fixed.includes(x) && x !== "br" ? x : !fixed.includes(y) && y !== "br" ? y : null;
      if (k === null) continue;
      const to = k === x ? ry - 1 : rx + 1;
      if (to < 0 || to > g.n - 1) continue;
      out[k] = to;
      if (!forced.includes(k)) forced.push(k);
      moved = true;
    }
    if (!moved) break;
  }
  // Whatever the passes above left: a found moment is never stored on the wrong side of another (a hole in the video
  // that swallows a landing and the release could leave the front foot before a back foot the user had placed). The
  // found one of the pair is left out; the release and a placed moment stay.
  for (const [x, y] of apart) {
    const rx = out[x], ry = out[y];
    if (rx === null || rx === undefined || ry === null || ry === undefined || rx <= ry) continue;
    const k = !fixed.includes(x) && x !== "br" ? x : !fixed.includes(y) && y !== "br" ? y : null;
    if (k !== null) out[k] = null;
  }
  return out;
}

/** Of the frames in `frames`, those whose two neighbours are no more than `span` seconds apart (`ts`: the frames'
 * times in real seconds).
 *
 * For the one-frame wrist misread (events.mendWristSpikes) on a clip that skipped frames. The mend runs on the
 * gap-filled copy, and there a put-back frame beside a misread sits half-way up it: the misread is two frames wide,
 * is not mended, and reads as an arm going up and over. So a misread the real frames show is mended on the real
 * frames first, but only where its neighbours are this close: 0.08 s is two steps at 25 frames a second, the slowest
 * rate the one-frame rule was checked at (a true release holds the wrist up for two frames there). Further apart, a
 * true release is itself one frame wide and cannot be told from a misread: mending every such frame on the real
 * frames gave the wrong arm or a release a third of a second out on 58 of 411 stored clips with frames removed, so
 * those are left to the copy as before. On those 411 this rule changes nothing. */
export function closeInTime(ts: number[], frames: readonly number[], span: number = GAPFILL.mendSpan): number[] {
  return frames.filter((t) => t >= 1 && t + 1 < ts.length && ts[t + 1] - ts[t - 1] <= span + 1e-6);
}
