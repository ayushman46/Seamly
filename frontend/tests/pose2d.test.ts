/** Parity of engine/pose2d.ts (and its scipy/numpy ports) with Python cases generated from the fixture keypoints. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURES, loadFixture } from "./fixtures";
import {
  akima1d, assemble, bodyHeightPx, butter, filtfilt, fixSwaps, hampel, interpolateGaps, npInterp, smoothKeypoints, SWAP, wristMisread,
  uniformFilter1dScipy,
} from "../src/engine/pose2d";
import { npPercentile, unwrap } from "../src/engine/events";
import type { Detection } from "../src/engine/bowler";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const CASES: Any = JSON.parse(readFileSync(join(__dirname, "fixtures", "pose_events_bowler_cases.json"), "utf8"));

/** Max |a-b| over nested arrays; NaN/null on both sides count as equal. */
function maxDiff(a: Any, b: Any): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return Infinity;
    return a.reduce((m: number, v: Any, i: number) => Math.max(m, maxDiff(v, b[i])), 0);
  }
  const na = a === null || Number.isNaN(a), nb = b === null || Number.isNaN(b);
  if (na || nb) return na && nb ? 0 : Infinity;
  return Math.abs(a - b);
}
/** Like maxDiff, relative to max(|b|, 1). */
function maxRel(a: Any, b: Any): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return Infinity;
    return a.reduce((m: number, v: Any, i: number) => Math.max(m, maxRel(v, b[i])), 0);
  }
  const na = a === null || Number.isNaN(a), nb = b === null || Number.isNaN(b);
  if (na || nb) return na && nb ? 0 : Infinity;
  return Math.abs(a - b) / Math.max(1, Math.abs(b));
}
const PX = 1e-6;   // px tolerance asked for; most cases agree to ~1e-12
const EXACT = 1e-9;   // expected outputs are stored to 12 significant digits
/** Same zero/non-zero pattern (outlier rejection decisions) and values within EXACT. */
function sameConf(a: number[][], b: number[][]) {
  expect(a.map((r) => r.map((v) => v > 0))).toEqual(b.map((r) => r.map((v) => v > 0)));
  expect(maxDiff(a, b)).toBeLessThan(EXACT);
}

describe("scipy / numpy primitives", () => {
  it.each((CASES.signal as Any[]).map((c, i) => [i, c.fn, c]))("#%i %s", (_i, fn, c: Any) => {
    const a = c.args;
    switch (fn) {
      case "butter": {
        const [b, aa] = butter(a.N, a.Wn);
        expect(maxDiff([b, aa], c.out)).toBeLessThan(1e-13);
        break;
      }
      case "filtfilt":
        expect(maxRel(filtfilt(a.b, a.a, a.x, a.padlen), c.out)).toBeLessThan(1e-11);
        break;
      case "akima":
        expect(maxRel(akima1d(a.x, a.y)(a.xs), c.out)).toBeLessThan(1e-12);
        break;
      case "interp":
        expect(maxRel(npInterp(a.xs, a.x, a.y), c.out)).toBeLessThan(1e-14);
        break;
      case "uniform_filter1d":
        expect(maxRel(uniformFilter1dScipy(a.x, a.size), c.out)).toBeLessThan(1e-13);
        break;
      case "percentile":
        expect(maxRel(npPercentile(a.x, a.q), c.out)).toBeLessThan(1e-14);
        break;
      case "unwrap":
        expect(maxRel(unwrap(a.x), c.out)).toBeLessThan(1e-14);
        break;
      default:
        throw new Error(fn);
    }
  });
});

describe.each(FIXTURES)("pose2d parity: %s", (name) => {
  const fx = loadFixture(name);
  const sa = fx.stage_a;
  const fps = fx.stage_a_meta.fps * fx.stage_a_meta.options.slowmo_factor;
  const resolve = (v: Any) => (v === "$kp" ? sa.kp : v === "$kc" ? sa.kc : v === "$kp15" ? sa.kp.slice(0, 15) : v);
  const cases: Any[] = CASES.pose2d[name];

  it.each(cases.map((c, i) => [i, c.fn, c]))("#%i %s", (_i, fn, c: Any) => {
    const a: Any = Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, resolve(v)]));
    switch (fn) {
      case "hampel":
        sameConf(hampel(a.kp, a.kc, a.fps, a.n_sigma), c.out);
        break;
      case "fix_swaps": {
        const [kp, kc, n] = fixSwaps(a.kp, a.kc, a.switch_cost, a.check_attach ?? false);
        expect(n).toBe(c.out[2]);
        if (a.switch_cost !== undefined) expect(n).toBeGreaterThan(0);   // the injected swaps are found
        expect(maxDiff(kp, c.out[0])).toBeLessThan(EXACT);
        sameConf(kc, c.out[1]);
        break;
      }
      case "interpolate_gaps": {
        const [kp, kc] = interpolateGaps(a.kp, a.kc, a.fps, a.max_gap_s);
        expect(maxDiff(kp, c.out[0])).toBeLessThan(PX);
        expect(maxRel(kp, c.out[0])).toBeLessThan(1e-11);
        expect(maxDiff(kc, c.out[1])).toBeLessThan(EXACT);
        break;
      }
      case "smooth_keypoints":
        // float32 output: allow one float32 ulp in case the float64 results straddle a rounding boundary
        expect(maxRel(smoothKeypoints(a.kp, a.fps), c.out)).toBeLessThan(1.2e-7);
        expect(maxDiff(smoothKeypoints(a.kp, a.fps), c.out)).toBeLessThan(PX);
        break;
      case "body_height_px":
        expect(maxDiff(bodyHeightPx(a.kp, a.kc), c.out)).toBeLessThan(PX);
        break;
      case "assemble": {
        const tracked = new Map<number, Detection>((a.tracked as Any[]).map((d) => [d.frame, d]));
        const [kp, kc] = assemble(a.refined, tracked, a.f0, a.f1);
        expect(maxRel(kp, c.out[0])).toBeLessThan(1e-11);
        sameConf(kc, c.out[1]);
        break;
      }
      case "chain": {
        // assemble -> hampel -> fix_swaps -> interpolate_gaps -> smooth_keypoints, as stage A runs them. Python's
        // float32 run stores interpolated samples as float32 (<= ~6e-5 px off the float64 values); decisions match.
        const tol = a.dtype === "float32" ? 2e-4 : PX;
        const asm = cases.find((x) => x.fn === "assemble");
        const tracked = new Map<number, Detection>((asm.args.tracked as Any[]).map((d) => [d.frame, d]));
        const [akp, akc] = assemble(asm.args.refined, tracked, asm.args.f0, asm.args.f1);
        const hk = hampel(akp, akc, a.fps);
        sameConf(hk, c.out.kc_hampel);
        const [sk, sc, nsw] = fixSwaps(akp, hk, 0.25, true);
        expect(nsw).toBe(c.out.swaps);
        const [ik, ic] = interpolateGaps(sk, sc, a.fps);
        expect(maxDiff(ik, c.out.kp)).toBeLessThan(tol);
        expect(ic.map((r) => r.map((v) => v > 0))).toEqual(c.out.kc.map((r: number[]) => r.map((v) => v > 0)));
        expect(maxDiff(ic, c.out.kc)).toBeLessThan(a.dtype === "float32" ? 1e-8 : EXACT);
        expect(maxDiff(smoothKeypoints(ik, a.fps), c.out.kp_s)).toBeLessThan(tol);
        break;
      }
      default:
        throw new Error(fn);
    }
  });

  it("smooth_keypoints(stage_a.kp) reproduces the stored stage_a.kp_s", () => {
    // stage A smooths the full window, then may trim it (_usable_length); compare away from the trimmed end
    const ks = smoothKeypoints(sa.kp, fps);
    const T = sa.kp_s.length;
    const n = Math.max(0, T - 20);
    // stored values are float32 (rounded to 7 decimals in the fixture): ~5e-8 px everywhere, ~3e-5 px where float32
    // padding arithmetic differs; bumrah_behind's window was trimmed after smoothing, which shows near its end
    expect(maxDiff(ks.slice(0, n), sa.kp_s.slice(0, n))).toBeLessThan(1e-4);
  });
});

describe("fixSwaps: a flicker is fixed, limbs that really cross are left alone", () => {
  // shoulders at x = 100 (left) and 160 (right); each elbow and wrist hangs under its own shoulder. In some frames
  // the detector hands the forearms back swapped.
  const frame = (swapped: boolean) => {
    const p: number[][] = Array.from({ length: 17 }, () => [130, 200]);
    p[5] = [100, 100]; p[6] = [160, 100]; p[11] = [105, 220]; p[12] = [155, 220];
    p[7] = swapped ? [165, 150] : [95, 150]; p[8] = swapped ? [95, 150] : [165, 150];
    p[9] = swapped ? [170, 200] : [90, 200]; p[10] = swapped ? [90, 200] : [170, 200];
    return p;
  };
  const conf = (T: number) => Array.from({ length: T }, () => Array(17).fill(0.9) as number[]);
  it("puts back a two-frame swap of the forearms (the fix shortens their tie to the shoulders)", () => {
    const kp = Array.from({ length: 40 }, (_, t) => frame(t === 20 || t === 21));
    for (const check of [false, true]) {
      const [out, , n] = fixSwaps(kp, conf(40), 0.25, check);
      expect(n).toBeGreaterThan(0);
      expect(out[20][7]).toEqual([95, 150]);
      expect(out[21][10]).toEqual([170, 200]);
    }
  });
  it("leaves the forearms alone when relabelling would hang them from the far shoulders (a real front-on delivery)", () => {
    // the detector's own keypoints for 66 frames of a club bowler seen from in front; a much larger model's wrists
    // on the same frames are the reference
    const f = JSON.parse(readFileSync(join(__dirname, "fixtures", "front_on_forearms.json"), "utf8"));
    const wristError = (kp: number[][][]) => {
      let sum = 0, both = 0;
      kp.forEach((p, t) => {
        const e = [9, 10].map((j, i) => Math.hypot(p[j][0] - f.ref_wrists[t][i][0], p[j][1] - f.ref_wrists[t][i][1]) / f.torso[t]);
        sum += (e[0] + e[1]) / 2; if (e[0] > 0.4 && e[1] > 0.4) both++;
      });
      return [sum / kp.length, both];
    };
    const [bad, , nBad] = fixSwaps(f.kp, f.kc, 0.25, false);
    expect(nBad).toBe(31);                           // the smoothest path relabels the first half of the clip
    expect(wristError(bad)[1]).toBeGreaterThan(25);  // ... and puts both wrists on the wrong arms there
    const [good, , nGood] = fixSwaps(f.kp, f.kc, 0.25, true);
    expect(nGood).toBe(0);
    const [err, both] = wristError(good);
    expect(err).toBeLessThan(0.2);                   // torso lengths
    expect(both).toBeLessThanOrEqual(1);
  });
});

describe("fixSwaps: the shoulders cannot be turned against the hips", () => {
  // seen from in front and leaning over: the shoulders (left one on the right of the picture) stand well to one side of
  // the hips, so both labellings hang about as far from them. The left arm is up and the right down, and at frame 8 the
  // other way round, as in a delivery filmed at a low frame rate: exchanging the arms is the smoother path.
  const T = 24, turn = 8;
  const pose = (t: number, flicker = false): number[][] => {
    const k = Array.from({ length: 17 }, () => [200, 60]);
    const [l, r] = flicker ? [6, 5] : [5, 6], up = t < turn ? 1 : -1;
    k[l] = [335, 100]; k[r] = [265, 100]; k[l + 2] = [335, 100 - 90 * up]; k[r + 2] = [265, 100 + 90 * up]; k[l + 4] = [335, 100 - 180 * up]; k[r + 4] = [265, 100 + 180 * up];
    k[11] = [225, 230]; k[12] = [175, 230]; k[13] = [225, 310]; k[14] = [175, 310]; k[15] = [225, 390]; k[16] = [175, 390];
    return k;
  };
  const conf = Array.from({ length: T }, () => Array(17).fill(0.9) as number[]);
  const run = (kp: number[][][], cross: boolean) => { const was = SWAP.cross; SWAP.cross = cross; try { return fixSwaps(kp, conf, 0.25, true); } finally { SWAP.cross = was; } };

  it("leaves arms alone that were read the same way round as the hips", () => {
    const kp = Array.from({ length: T }, (_, t) => pose(t));
    const old = run(kp, false)[0], now = run(kp, true)[0];
    expect(old.slice(0, turn).every((f) => f[5][0] === 265)).toBe(true);   // without the check: exchanged
    expect(now).toEqual(kp);
  });

  it("still puts back a real flicker, where the detector turned the shoulders against the hips", () => {
    const kp = Array.from({ length: T }, (_, t) => pose(20, t === 12 || t === 13));
    const out = run(kp, true)[0];
    out.forEach((f) => { expect(f[5]).toEqual([335, 100]); expect(f[9]).toEqual([335, 280]); });
  });
});

describe("wristMisread: a forearm whose wrist is not believed", () => {
  // right-arm bowler from behind, trunk 100 px, forearms 50 px; the release is frame 10 of 30, 30 frames a second
  const T = 30, BR = 10, FPS = 30;
  const pose = (): number[][] => {
    const k = Array.from({ length: 17 }, () => [200, 40]);
    k[5] = [170, 100]; k[7] = [165, 150]; k[9] = [160, 199.7]; k[6] = [230, 100]; k[8] = [235, 150]; k[10] = [240, 199.7];
    k[11] = [180, 200]; k[12] = [220, 200]; k[13] = [180, 280]; k[14] = [220, 280]; k[15] = [180, 360]; k[16] = [220, 360];
    return k;
  };
  const clip = () => Array.from({ length: T }, pose), conf = () => Array.from({ length: T }, () => Array(17).fill(0.9) as number[]);
  const at = (v: boolean[]) => v.flatMap((x, t) => (x ? [t] : []));
  const run = (kp: number[][][], kc: number[][], drawn = kp) => { const m = wristMisread(kp, drawn, kc, 1, BR, FPS); return [at(m.other), at(m.bowling)]; };

  it("marks nothing on arms read right, however unsure", () => {
    expect(run(clip(), conf())).toEqual([[], []]);
    expect(run(clip(), conf().map((c) => c.map(() => 0.56)))).toEqual([[], []]);
  });

  it("marks the bowling wrist read on the other hand, just after the release only, and only when it is the less sure", () => {
    const kp = clip(), kc = conf();
    for (let t = 4; t < 25; t++) { kp[t][10] = [163, 195]; kc[t][10] = 0.7; }
    expect(run(kp, kc)).toEqual([[], [11, 12, 13, 14, 15, 16]]);   // up to 0.2 s after it
    for (let t = 4; t < 25; t++) kc[t][10] = 0.85;
    expect(run(kp, kc)).toEqual([[], []]);
  });

  it("marks a wrist drawn far from where it was read", () => {
    const kp = clip(), drawn = clip();
    drawn[5][9] = [160, 160]; drawn[6][9] = [160, 170];   // 40 and 30 px off: over and under 0.7 of a 50 px forearm
    expect(run(kp, conf(), drawn)).toEqual([[5], []]);
  });

  it("marks a wrist that jumps away for one frame, not the neighbour it makes jump, and not one the model is sure of", () => {
    const kp = clip(), kc = conf();
    kp[20][10] = [350, 120]; kc[20][10] = 0.6;
    expect(run(kp, kc)).toEqual([[], [20]]);
    kc[20][10] = 0.95;
    expect(run(kp, kc)).toEqual([[], []]);
  });

  it("marks both forearms when the wrists alone were exchanged", () => {
    const kp = clip();
    [kp[22][9], kp[22][10]] = [kp[22][10], kp[22][9]];
    const [other, bowling] = run(kp, conf());
    expect(other).toContain(22); expect(bowling).toContain(22);
  });
});
