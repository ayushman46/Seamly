/** Frames a video skipped, put back for the timing (engine/gapfill.ts). Synthetic data only. */
import { describe, expect, it } from "vitest";
import { GAPFILL, closeInTime, fillSeries, gapMap, momentsToReal, toFilled, toReal, usualStep } from "../src/engine/gapfill";
import { bestUpswing, detectEvents, mendWristSpikes } from "../src/engine/events";
import { sideForArm } from "../src/engine/types";
import type { Arr2, Arr3 } from "../src/engine/nd";

const even = (n: number, fps = 30) => Array.from({ length: n }, (_, i) => i / fps);
/** frame times of an evenly timed clip of `n` frames with the frames in `gone` missing */
const without = (n: number, gone: number[], fps = 30) => even(n, fps).filter((_, i) => !gone.includes(i));

describe("the switch", () => {
  it("is there, and a step of one and a half usual steps counts as a skipped frame", () => {
    expect(typeof GAPFILL.on).toBe("boolean");
    expect(GAPFILL.step).toBe(1.5);
  });
});

describe("gapMap", () => {
  it("makes no map for an evenly timed clip, or one with only a phone clock's jitter", () => {
    expect(gapMap(even(60), 0, 60)).toBeNull();
    expect(gapMap(even(60).map((t, i) => t + (i % 2 ? 0.004 : -0.004)), 0, 60)).toBeNull();
    expect(gapMap(even(60).map((t) => Math.round(t * 1000) / 1000), 5, 50)).toBeNull();
  });
  it("makes no map when the skipped frames are outside the analysed frames", () => {
    const ts = without(60, [50]);   // the long step is from frame 49 to 50 of what is left
    expect(gapMap(ts, 0, 49)).toBeNull();
    expect(gapMap(ts, 0, 50)).toBeNull();     // frames 0 to 49: the long step ends on frame 50, outside
    expect(gapMap(ts, 50, 59)).toBeNull();
    expect(gapMap(ts, 0, 51)).not.toBeNull();
  });
  it("makes no map for a clip too short to know its usual step, or with broken times", () => {
    expect(gapMap([0, 0.033, 0.1], 0, 3)).toBeNull();
    expect(gapMap([], 0, 0)).toBeNull();
    expect(gapMap(even(20).map(() => NaN), 0, 20)).toBeNull();
    expect(usualStep([0, 0, 0, 0, 0, 0])).toBeNull();
  });
  it("puts one frame back where one is missing, and two where two are", () => {
    const g = gapMap(without(30, [10, 20, 21]), 0, 27)!;
    expect(g.n).toBe(27);
    expect(g.putBack).toBe(3);
    expect(g.len).toBe(30);
    expect(g.src[10]).toEqual([9, 10, 0.5]);
    expect(g.src[20]).toEqual([18, 19, 1 / 3]);
    expect(g.src[21]).toEqual([18, 19, 2 / 3]);
    // every real frame is in the copy once, in order
    expect(g.at).toEqual(Array.from({ length: 27 }, (_, i) => i + (i >= 10 ? 1 : 0) + (i >= 19 ? 2 : 0)));
    g.at.forEach((f, i) => expect(g.src[f]).toEqual([i, i, 0]));
  });
  it("counts from the start of the analysed frames", () => {
    const g = gapMap(without(40, [25]), 20, 39)!;
    expect(g.n).toBe(19);
    expect(g.src[5]).toEqual([4, 5, 0.5]);   // between window frames 4 and 5 (clip frames 24 and 25)
  });
  it("judges a step against the usual step of the whole clip, so a stretch that is mostly gaps is still filled", () => {
    // 2 of every 3 frames gone over frames 30 to 59 of a 90-frame clip, the rest even
    const gone = Array.from({ length: 30 }, (_, i) => 30 + i).filter((i) => (i - 30) % 3 !== 0);
    const ts = without(90, gone);
    const g = gapMap(ts, 28, 45)!;
    expect(g.putBack).toBeGreaterThanOrEqual(20);
    // the copy is evenly timed again
    const tf = fillSeries(g, ts.slice(28, 45));
    for (let i = 1; i < tf.length; i++) expect(tf[i] - tf[i - 1]).toBeCloseTo(1 / 30, 6);
  });
  it("splits a long pause into no more than the most steps allowed", () => {
    const ts = even(40).map((t, i) => (i >= 20 ? t + 5 : t));
    const g = gapMap(ts, 0, 40)!;
    expect(g.putBack).toBe(GAPFILL.max - 1);
  });
  it("leaves a step just under the bar alone and fills one on it", () => {
    const ts = (k: number) => even(40).map((t, i) => (i >= 20 ? t + k / 30 : t));
    expect(gapMap(ts(0.45), 0, 40)).toBeNull();
    expect(gapMap(ts(0.55), 0, 40)!.putBack).toBe(1);
    expect(gapMap(ts(0.55), 0, 40, 2)).toBeNull();
  });
});

describe("fillSeries", () => {
  const g = gapMap(without(30, [10, 20, 21]), 0, 27)!;
  it("puts a missing frame on the straight line between its neighbours, at any depth", () => {
    const xs = Array.from({ length: 27 }, (_, i) => i * 10);
    const f = fillSeries(g, xs);
    expect(f.length).toBe(30);
    expect(f[10]).toBeCloseTo(95, 9);
    expect(f[20]).toBeCloseTo(180 + 10 / 3, 9);
    expect(f[21]).toBeCloseTo(180 + 20 / 3, 9);
    const kp: Arr3 = xs.map((x) => [[x, -x], [2 * x, 7]]);
    const fk = fillSeries(g, kp);
    expect(fk[10]).toEqual([[95, -95], [190, 7]]);
  });
  it("keeps the real frames as they are (the same objects), and nothing of the input changes", () => {
    const kp: Arr3 = Array.from({ length: 27 }, (_, i) => [[i, i]]);
    const copy = JSON.stringify(kp);
    const fk = fillSeries(g, kp);
    g.at.forEach((f, i) => expect(fk[f]).toBe(kp[i]));
    expect(JSON.stringify(kp)).toBe(copy);
  });
  it("gives nothing where a neighbour has nothing (feet not seen on one side of the gap)", () => {
    const feet: (number[][] | null)[] = Array.from({ length: 27 }, (_, i) => (i === 9 ? null : [[i, i, 1]]));
    const f = fillSeries(g, feet);
    expect(f[10]).toBeNull();
    expect(f[20]).not.toBeNull();
  });
});

describe("to the copy and back", () => {
  const g = gapMap(without(30, [10, 20, 21, 22]), 0, 26)!;   // one frame gone after real 9, three after real 18
  it("a real frame goes to its place in the copy and comes back as itself", () => {
    for (let i = 0; i < g.n; i++) expect(toReal(g, toFilled(g, i))).toBe(i);
  });
  it("a frame number off either end of the clip keeps its distance from that end", () => {
    expect(toFilled(g, -4)).toBe(-4);
    expect(toFilled(g, g.n - 1 + 3)).toBe(g.len - 1 + 3);
    expect(toReal(g, -4)).toBe(0);
    expect(toReal(g, g.len + 9)).toBe(g.n - 1);
  });
  it("a put-back frame goes to the nearer real neighbour, and to the earlier one when half-way", () => {
    expect(toReal(g, 10)).toBe(9);          // the only frame of a two-step gap: half-way, earlier
    // three frames put back between real 18 and 19 (copy frames 19, 20, 21 at 0.25, 0.5, 0.75 of the way)
    expect(g.src[20]).toEqual([18, 19, 0.25]);
    expect(toReal(g, 20)).toBe(18);
    expect(toReal(g, 21)).toBe(18);         // half-way: earlier
    expect(toReal(g, 22)).toBe(19);
  });
  it("never changes the order of two frames", () => {
    let last = -1;
    for (let f = 0; f < g.len; f++) { const r = toReal(g, f); expect(r).toBeGreaterThanOrEqual(last); last = r; }
  });
});

describe("momentsToReal", () => {
  // real frames 0..25; copy: one put back after real 9 (copy 10), three after real 18 (copy 20, 21, 22)
  const g = gapMap(without(30, [10, 20, 21, 22]), 0, 26)!;
  const F = (i: number) => toFilled(g, i);
  it("moments on real frames come back as those frames; null stays null; a moment not given is not invented", () => {
    const r = momentsToReal(g, { bfc: F(5), ffc: null, br: F(12), ft: F(25) });
    expect(r).toEqual({ bfc: 5, ffc: null, br: 12, ft: 25 });
    expect("uah" in r).toBe(false);
  });
  it("a moment on a put-back frame goes to the nearer real frame, the earlier one on a tie", () => {
    expect(momentsToReal(g, { bfc: 10, br: F(15) })).toEqual({ bfc: 9, br: 15 });
    expect(momentsToReal(g, { bfc: 20, br: F(22) })).toEqual({ bfc: 18, br: 22 });
    expect(momentsToReal(g, { bfc: 22, br: F(22) })).toEqual({ bfc: 19, br: 22 });
  });
  it("two moments found apart inside one gap take the frames either side of it", () => {
    expect(momentsToReal(g, { bfc: 20, ffc: 21, br: F(22) })).toEqual({ bfc: 18, ffc: 19, br: 22 });
    // (both nearer the later frame: the earlier one goes back)
    expect(momentsToReal(g, { ffc: 21, uah: 22, br: F(22) })).toEqual({ ffc: 18, uah: 19, br: 22 });
  });
  it("a moment beside a real one it would land on goes to its other neighbour", () => {
    // found a quarter of the way into the gap after real 18, with another moment on real 18 itself
    expect(momentsToReal(g, { bfc: F(18), ffc: 20, br: F(22) })).toEqual({ bfc: 18, ffc: 19, br: 22 });
    // found three quarters of the way, with the release on real 19: back to 18
    expect(momentsToReal(g, { ffc: 22, br: F(19) })).toEqual({ ffc: 18, br: 19 });
  });
  it("moves the one that loses least", () => {
    // copy 20 (a quarter of the way) and copy 21 (half-way) both go to real 18; the half-way one loses nothing by going on
    expect(momentsToReal(g, { bfc: 20, ffc: 21 })).toEqual({ bfc: 18, ffc: 19 });
  });
  it("leaves two moments on one frame when no real frame is free between their neighbours", () => {
    // real 18 and real 19 are both taken: the one found in the gap between them stays on its nearest
    const r = momentsToReal(g, { bfc: F(18), ffc: 20, uah: F(19), br: F(21) });
    expect(r).toEqual({ bfc: 18, ffc: 18, uah: 19, br: 21 });
  });
  it("never moves a moment the user placed, and moves the other one out of its way", () => {
    // the user put the release on real 19; front-foot contact found three quarters of the way to it
    expect(momentsToReal(g, { ffc: 22, br: F(19) }, ["br"])).toEqual({ ffc: 18, br: 19 });
    // the user put front-foot contact on real 18; the upper arm found a quarter past it
    expect(momentsToReal(g, { ffc: F(18), uah: 20, br: F(20) }, ["ffc"])).toEqual({ ffc: 18, uah: 19, br: 20 });
    // both placed by the user: both exactly as given
    expect(momentsToReal(g, { bfc: F(3), ffc: F(4), uah: null, br: F(18), ft: F(19) }, ["bfc", "ffc", "br", "ft"]))
      .toEqual({ bfc: 3, ffc: 4, uah: null, br: 18, ft: 19 });
  });
  const APART = [["bfc", "ffc"], ["ffc", "br"], ["bfc", "br"], ["uah", "br"], ["br", "ft"]] as const;
  it("puts a pair the app keeps in order on different frames when one real frame is all there is between them", () => {
    // back foot on real 18, front foot found a quarter of the way to real 19, release on real 19: the front foot
    // cannot go on (the release is there), so the back foot goes one frame back, and is named as put off its frame
    const forced: ("bfc" | "ffc" | "uah" | "br" | "ft")[] = [];
    expect(momentsToReal(g, { bfc: F(18), ffc: 20, br: F(19) }, [], APART, forced)).toEqual({ bfc: 17, ffc: 18, br: 19 });
    expect(forced).toEqual(["bfc"]);
    // the release is never the one moved: the follow-through found beside it in a gap goes on
    const f2: ("bfc" | "ffc" | "uah" | "br" | "ft")[] = [];
    expect(momentsToReal(g, { br: 20, ft: 21, bfc: F(18) }, [], APART, f2)).toEqual({ bfc: 17, br: 18, ft: 19 });
    expect(f2).toEqual(["bfc"]);
  });
  it("names nothing as put off its frame when every moment has a frame of its own", () => {
    const forced: ("bfc" | "ffc" | "uah" | "br" | "ft")[] = [];
    expect(momentsToReal(g, { bfc: F(3), ffc: 10, uah: 22, br: F(19), ft: F(25) }, [], APART, forced)).toEqual({ bfc: 3, ffc: 9, uah: 18, br: 19, ft: 25 });
    expect(forced).toEqual([]);
  });
  it("does not move the user's moment to part a pair, and leaves a pair together when both are the user's", () => {
    const forced: ("bfc" | "ffc" | "uah" | "br" | "ft")[] = [];
    // the user's upper-arm marker on real 18, the release found a quarter past it with the follow-through on real 19
    const r = momentsToReal(g, { uah: F(18), br: 20, ft: F(19) }, ["uah", "ft"], APART, forced);
    expect(r.uah).toBe(18); expect(r.ft).toBe(19);
    expect(momentsToReal(g, { bfc: F(18), ffc: F(18) }, ["bfc", "ffc"], APART)).toEqual({ bfc: 18, ffc: 18 });
  });
  it("leaves a pair found on the same frame, or with no frame to go to, as it is", () => {
    const g0 = gapMap(without(30, [1, 2, 3]), 0, 27)!;   // three frames gone straight after the first
    expect(momentsToReal(g0, { bfc: 1, ffc: 1 }, [], APART)).toEqual({ bfc: 0, ffc: 0 });
    expect(momentsToReal(g0, { bfc: 0, ffc: 1 }, [], APART)).toEqual({ bfc: 0, ffc: 1 });   // (found apart: the front foot goes on to the frame after the gap)
  });
  it("keeps the order the moments were found in, whatever they are", () => {
    let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const keys = ["bfc", "ffc", "uah", "br", "ft"] as const;
    for (let n = 0; n < 400; n++) {
      const fs = keys.map(() => Math.floor(rnd() * g.len)).sort((a, b) => a - b);
      const m = Object.fromEntries(keys.map((k, i) => [k, rnd() < 0.15 ? null : fs[i]]));
      const r = momentsToReal(g, m);
      let lastF = -1, lastR = -1;
      for (const k of keys) {
        if (m[k] === null) { expect(r[k]).toBeNull(); continue; }
        const v = r[k] as number;
        expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(g.n);
        // one of the two real frames either side of where it was found
        const [a, b] = g.src[m[k] as number];
        expect([a, b]).toContain(v);
        if (lastF >= 0) { expect(v).toBeGreaterThanOrEqual(lastR); if (m[k] === lastF) expect(v).toBe(lastR); }
        lastF = m[k] as number; lastR = v;
      }
    }
  });
});

// A stick bowler, side-on, right arm, running to the right: the pelvis travels, the back foot plants at -0.32 s, the
// front foot at -0.12 s, the arm comes over at 0 (times from the release). Made up; no footage behind it.
function bowler(fps: number, taus: number[]) {
  const v = 900, A = 130, BFC = -0.32, FFC = -0.12, FT = 0.35, rate = 900;
  const px = (tau: number) => 600 + v * Math.min(tau, 0) + 200 * Math.max(0, Math.min(tau, 0.4));
  const kp: Arr3 = [], kc: Arr2 = [], P: Arr3 = [];
  for (const tau of taus) {
    const hx = px(tau), f: number[][] = Array.from({ length: 17 }, () => [0, 0]);
    const shY = 400, hipY = 600, anY = 800;
    f[11] = [hx - 5, hipY]; f[12] = [hx + 5, hipY]; f[5] = [hx - 5, shY]; f[6] = [hx + 5, shY];
    for (const j of [0, 1, 2, 3, 4]) f[j] = [hx + 10, shY - 60];
    const backX = tau <= BFC ? px(tau) - 60 : tau <= 0.05 ? px(BFC) - 60 : tau <= FT ? px(BFC) - 60 + (px(FT) + 120 - (px(BFC) - 60)) * ((tau - 0.05) / (FT - 0.05)) : px(FT) + 120;
    const frontX = tau <= FFC ? px(tau) + 250 + 400 * (tau - FFC) : px(FFC) + 250;
    f[16] = [backX, anY]; f[15] = [frontX, anY];
    f[14] = [(f[12][0] + backX) / 2 + 10, 700]; f[13] = [(f[11][0] + frontX) / 2 + 10, 700];
    const th = Math.max(-180, Math.min(135, tau * rate)) * Math.PI / 180;
    f[10] = [f[6][0] + A * Math.sin(th), shY - A * Math.cos(th)]; f[8] = [(f[6][0] + f[10][0]) / 2, (shY + f[10][1]) / 2];
    const tf = (tau < -0.1 ? 60 : Math.min(170, 60 + (tau + 0.1) * 400)) * Math.PI / 180;
    f[9] = [f[5][0] + A * Math.sin(tf), shY - A * Math.cos(tf)]; f[7] = [(f[5][0] + f[9][0]) / 2, (shY + f[9][1]) / 2];
    kp.push(f); kc.push(new Array(17).fill(0.9)); P.push(Array.from({ length: 17 }, () => [0, 0, 0]));
  }
  const body = kp.map((f) => Math.hypot((f[5][0] + f[6][0]) / 2 - (f[15][0] + f[16][0]) / 2, (f[5][1] + f[6][1]) / 2 - (f[15][1] + f[16][1]) / 2) / 0.8);
  const near = (x: number) => { let b = 0; taus.forEach((t, i) => { if (Math.abs(t - x) < Math.abs(taus[b] - x)) b = i; }); return b; };
  return { kp, kc, P, body, fps, near };
}

describe("a made-up delivery with frames skipped", () => {
  const fps = 60, side = sideForArm("right");
  const all = Array.from({ length: Math.round(1.8 * fps) + 1 }, (_, i) => -1 + i / fps);
  const find = (s: ReturnType<typeof bowler>, kp: Arr3, kc: Arr2, P: Arr3, body: number[], br: number) => detectEvents(kp, kc, kp, P, side, [0, -1, 0], [1, 0, 0], fps, body,
    [Math.max(0, br - Math.round(0.25 * s.fps)), Math.min(kp.length - 1, br + Math.round(0.1 * s.fps))], br, null, true);
  const full = bowler(fps, all), evFull = find(full, full.kp, full.kc, full.P, full.body, full.near(0));
  // every second frame gone from 0.45 s before the release to 0.10 s after it
  const kept = all.filter((t, i) => t < -0.45 || t > 0.1 || i % 2 === 0);
  const thin = bowler(fps, kept);
  const g = gapMap(kept, 0, kept.length)!;

  it("has its landings found at the wrong time when the frames are taken as evenly timed", () => {
    expect(kept.length).toBeLessThan(all.length - 10);
    const ev = find(thin, thin.kp, thin.kc, thin.P, thin.body, thin.near(0));
    const err = (k: "bfc" | "ffc") => Math.abs(kept[ev[k]!] - all[evFull[k]!]) * 1000;
    expect(Math.max(err("bfc"), err("ffc"))).toBeGreaterThan(50);
  });
  it("has them back within one real frame once the moments are found on the gap-filled copy and moved to real frames", () => {
    expect(g).not.toBeNull();
    const ev = find(thin, fillSeries(g, thin.kp), fillSeries(g, thin.kc), fillSeries(g, thin.P), fillSeries(g, thin.body), toFilled(g, thin.near(0)));
    const r = momentsToReal(g, { bfc: ev.bfc, ffc: ev.ffc, uah: ev.uah, br: ev.br, ft: ev.ft });
    const oneRealFrame = 2 / fps * 1000 + 1e-6;   // real frames are two steps apart where the gaps are
    for (const k of ["bfc", "ffc", "br"] as const) {
      expect(r[k]).not.toBeNull();
      expect(Number.isInteger(r[k])).toBe(true);
      expect(Math.abs(kept[r[k] as number] - all[evFull[k] as number]) * 1000).toBeLessThanOrEqual(oneRealFrame);
    }
    expect(r.bfc as number).toBeLessThan(r.ffc as number);
    expect(r.ffc as number).toBeLessThan(r.br as number);
  });
});

describe("moments left on the wrong side of one another", () => {
  it("are left out, never stored out of order", async () => {
    const g = await import("../src/engine/gapfill");
    // real frames at even steps, then a hole of ten steps after frame 12
    const ts: number[] = []; for (let i = 0; i <= 12; i++) ts.push(i / 30); for (let i = 1; i <= 6; i++) ts.push((12 + 10 + i) / 30);
    const map = g.gapMap(ts, 0, ts.length)!;
    expect(map).not.toBeNull();
    const rules: [string, string][] = [["bfc", "ffc"], ["ffc", "br"], ["bfc", "br"], ["uah", "br"], ["br", "ft"]];
    for (let a = 13; a < 20; a++) for (let b = a; b < 21; b++) {
      const forced: string[] = [];
      const r = g.momentsToReal(map, { bfc: g.toFilled(map, 12), ffc: a, uah: b, br: b, ft: b + 2 }, ["bfc"], rules as never, forced as never);
      expect(r.bfc).toBe(12);
      for (const [x, y] of rules) {
        const rx = (r as Record<string, number | null | undefined>)[x], ry = (r as Record<string, number | null | undefined>)[y];
        if (rx != null && ry != null) expect(rx).toBeLessThanOrEqual(ry);
      }
    }
  });
});

describe("a wrist misread for one frame beside a skipped frame", () => {
  // a figure standing with its arms down, the right wrist read straight up at frame 20 only. Made up.
  const figure = (n: number) => Array.from({ length: n }, (_, t) => {
    const f = Array.from({ length: 17 }, () => [300, 300]);
    f[5] = [290, 200]; f[6] = [310, 200]; f[11] = [290, 400]; f[12] = [310, 400];
    f[7] = [285, 260]; f[9] = [283, 320]; f[8] = [315, 260]; f[10] = [317, 320];
    if (t === 20) { f[8] = [315, 140]; f[10] = [317, 80]; }
    return f;
  });
  /** how clear an up-and-over the right arm shows once the moments' series is made: [as the copy alone mends it, with close misreads mended on the real frames first] */
  const score = (fps: number, gone: number[]): [number, number] => {
    const ts = Array.from({ length: 60 }, (_, i) => i / fps).filter((_, i) => !gone.includes(i));
    const kp: Arr3 = figure(60).filter((_, i) => !gone.includes(i)), kc: Arr2 = kp.map(() => new Array(17).fill(0.9));
    const g = gapMap(ts, 0, ts.length);
    const fill = <S,>(s: S[]): S[] => (g ? fillSeries(g, s) : s);
    const top = (k: Arr3) => bestUpswing(mendWristSpikes(fill(k), fps)[0], fill(kc), 6, 8, 10, 0, fill(k).length - 1, fps)[0];
    const [m, at] = mendWristSpikes(kp, fps), near = closeInTime(ts, at);
    return [top(kp), top(kp.map((f, t) => (near.includes(t) ? m[t] : f)))];
  };
  it("is mended as on any clip when no frame is missing beside it", () => {
    expect(score(60, [])).toEqual([0, 0]);
    expect(score(60, [40])).toEqual([0, 0]);
  });
  it("is not mended by the copy alone when a frame is missing beside it: it reads as an arm going up and over", () => {
    expect(score(60, [21])[0]).toBeGreaterThan(3.5);
    expect(score(60, [19])[0]).toBeGreaterThan(3.5);
    expect(score(120, [21, 22])[0]).toBeGreaterThan(3.5);
  });
  it("is mended on the real frames first where the frames either side of it are within 0.08 s of each other", () => {
    expect(score(60, [21])[1]).toBe(0);          // 50 ms from the frame before it to the frame after
    expect(score(60, [19])[1]).toBe(0);
    expect(score(50, [21])[1]).toBe(0);          // 60 ms
    expect(score(120, [21, 22])[1]).toBe(0);     // two frames missing at 120 a second: 33 ms
    expect(score(240, [18, 19, 21, 22, 23])[1]).toBe(0);
  });
  it("is left to the copy where they are further apart: there a true release is one frame wide too", () => {
    for (const [fps, gone] of [[30, [21]], [25, [19]], [60, [21, 22, 23, 24]]] as [number, number[]][]) {
      const [copy, both] = score(fps, gone);
      expect(both).toBe(copy);
      expect(copy).toBeGreaterThan(3.5);
    }
  });
  it("closeInTime keeps only frames with both neighbours and those neighbours close", () => {
    const ts = [0, 0.02, 0.04, 0.10, 0.12, 0.20, 0.30];
    expect(closeInTime(ts, [0, 1, 2, 3, 4, 5, 6])).toEqual([1, 2, 3]);   // spans 0.04, 0.08, 0.08; then 0.10, 0.18; ends have one neighbour
    expect(closeInTime(ts, [4], 0.1)).toEqual([4]);
    expect(closeInTime(ts, [])).toEqual([]);
    expect(GAPFILL.mendSpan).toBe(0.08);
  });
});
