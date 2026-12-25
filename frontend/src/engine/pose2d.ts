/**
 * 2D keypoint sequence assembly and cleanup for the bowler (port of backend/bowlnet/pose2d.py).
 *
 * Order of operations (follows markerless-biomechanics practice, e.g. Sports2D / OpenCap):
 *  1. merge top-down refined keypoints with tracker keypoints (fallback), confidence-gated
 *  2. Hampel outlier rejection per joint (window ~0.1 s, 3 MAD)
 *  3. left/right swap correction per limb chain (2-state Viterbi on motion continuity) - must run before 3D lifting,
 *     otherwise the lifter inherits the swaps
 *  4. short-gap interpolation (Akima), long gaps keep low confidence
 *  5. zero-lag Butterworth smoothing with joint-specific cut-offs (arms are left sharper than trunk/legs)
 *
 * Also hosts exact ports of the scipy/numpy routines this needs (Akima1DInterpolator, butter, lfilter_zi, filtfilt,
 * uniform_filter1d, np.interp, np.median). Python stores keypoints as float32; Math.fround mirrors the explicit
 * float32 casts (assemble, body_height_px, smooth_keypoints), everything else is float64.
 */
import type { Arr1, Arr2, Arr3 } from "./nd";
import type { Detection } from "./bowler";
import { round } from "./util";

// COCO indices
export const CHAINS: Record<string, [number[], number[]]> = {
  arm: [[5, 7, 9], [6, 8, 10]],
  // the forearms alone: when the arms cross at release a detector can swap elbows + wrists but not the shoulders,
  // which the whole-arm chain (shoulders included) can't repair
  forearm: [[7, 9], [8, 10]],
  leg: [[11, 13, 15], [12, 14, 16]],
  face: [[1, 3], [2, 4]],
};
export const ARM_JOINTS = new Set([7, 8, 9, 10]);

const f32 = Math.fround;
const pyRound = (x: number): number => Math.trunc(round(x));

// ---------------- numpy / scipy ports ----------------
/** np.median of a 1-D array (NaN if empty or any NaN). */
export function npMedian(a: Arr1): number {
  const n = a.length;
  if (!n || a.some((v) => Number.isNaN(v))) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  const h = n >> 1;
  return n % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** scipy.ndimage.uniform_filter1d(a, size, mode="nearest"): scipy's running-sum arithmetic. */
export function uniformFilter1dScipy(a: Arr1, size: number): Arr1 {
  const n = a.length;
  if (!n) return [];
  const s1 = Math.floor(size / 2);
  const at = (i: number) => a[Math.min(n - 1, Math.max(0, i - s1))];   // extended line, index 0 = a[-s1]
  const out = new Array<number>(n);
  let tmp = 0.0;
  for (let k = 0; k < size; k++) tmp += at(k);
  tmp /= size;
  out[0] = tmp;
  for (let k = 1; k < n; k++) {
    tmp += (at(k + size - 1) - at(k - 1)) / size;
    out[k] = tmp;
  }
  return out;
}

/** np.interp(x, xp, fp) for increasing xp (numpy's slope arithmetic, end values outside). */
export function npInterp(xs: Arr1, xp: Arr1, fp: Arr1): Arr1 {
  const n = xp.length;
  return xs.map((x) => {
    if (Number.isNaN(x)) return x;
    if (x < xp[0]) return fp[0];
    if (x > xp[n - 1]) return fp[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (xp[m] <= x) lo = m; else hi = m;
    }
    const j = x >= xp[n - 1] ? n - 1 : lo;
    if (j === n - 1 || xp[j] === x) return fp[j];
    const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
    let r = slope * (x - xp[j]) + fp[j];
    if (Number.isNaN(r)) {
      r = slope * (x - xp[j + 1]) + fp[j + 1];
      if (Number.isNaN(r) && fp[j] === fp[j + 1]) r = fp[j];
    }
    return r;
  });
}

/** scipy.interpolate.Akima1DInterpolator(x, y) (method="akima", extrapolate=False: NaN outside [x0, xn]).
 * x strictly increasing, n >= 2. Returns the evaluator. */
export function akima1d(x: Arr1, y: Arr1): (xs: Arr1) => Arr1 {
  const n = x.length;
  const dx = x.slice(1).map((v, i) => v - x[i]);
  let t: Arr1;
  if (n === 2) {
    const mk = (y[1] - y[0]) / dx[0];
    t = [mk, mk];
  } else {
    const m = new Array<number>(n + 3);
    for (let i = 0; i < n - 1; i++) m[i + 2] = (y[i + 1] - y[i]) / dx[i];
    // two additional points on the left ... and on the right
    m[1] = 2.0 * m[2] - m[3];
    m[0] = 2.0 * m[1] - m[2];
    m[n + 1] = 2.0 * m[n] - m[n - 1];
    m[n + 2] = 2.0 * m[n + 1] - m[n];
    // if m1 == m2 != m3 == m4, the slope at the breakpoint is not defined; this is the fill value
    t = Array.from({ length: n }, (_, i) => 0.5 * (m[i + 3] + m[i]));
    const dm = Array.from({ length: n + 2 }, (_, i) => Math.abs(m[i + 1] - m[i]));
    const f1 = dm.slice(2), f2 = dm.slice(0, n);
    const f12 = f1.map((v, i) => v + f2[i]);
    const lim = 1e-9 * f12.reduce((a, b) => (b > a || Number.isNaN(b) ? b : a), -Infinity);
    for (let i = 0; i < n; i++) if (f12[i] > lim) t[i] = (f1[i] * m[i + 1] + f2[i] * m[i + 2]) / f12[i];
  }
  // CubicHermiteSpline -> PPoly coefficients
  const c: Arr2 = dx.map((h, i) => {
    const slope = (y[i + 1] - y[i]) / h;
    const tt = (t[i] + t[i + 1] - 2 * slope) / h;
    return [tt / h, (slope - t[i]) / h - tt, t[i], y[i]];
  });
  return (xs: Arr1) => xs.map((xv) => {
    if (!(x[0] <= xv && xv <= x[n - 1])) return NaN;
    let i: number;
    if (xv === x[n - 1]) i = n - 2;
    else {
      let lo = 0, hi = n - 1;   // x[lo] <= xv < x[hi]
      while (hi - lo > 1) {
        const mm = (lo + hi) >> 1;
        if (x[mm] <= xv) lo = mm; else hi = mm;
      }
      i = lo;
    }
    // PPoly evaluate_poly1: sum of c[k] * s**(3-k), accumulated from the constant term
    const s = xv - x[i];
    let res = 0.0, z = 1.0;
    for (let k = 3; k >= 0; k--) {
      res = res + c[i][k] * z;
      if (k > 0) z *= s;
    }
    return res;
  });
}

type Cx = [number, number];
const cmul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
/** numpy's complex division (Smith's method). */
function cdiv(a: Cx, b: Cx): Cx {
  const [ar, ai] = a, [br, bi] = b;
  if (Math.abs(br) >= Math.abs(bi)) {
    const rat = bi / br, scl = 1.0 / (br + bi * rat);
    return [(ar + ai * rat) * scl, (ai - ar * rat) * scl];
  }
  const rat = br / bi, scl = 1.0 / (bi + br * rat);
  return [(ar * rat + ai) * scl, (ai * rat - ar) * scl];
}
/** np.poly(roots): polynomial coefficients from roots (complex). */
function polyC(roots: Cx[]): Cx[] {
  let a: Cx[] = [[1, 0]];
  for (const r of roots) {
    const v: Cx[] = [[1, 0], [-r[0], -r[1]]];
    const out: Cx[] = Array.from({ length: a.length + 1 }, () => [0, 0] as Cx);
    for (let i = 0; i < a.length; i++) {
      for (let k = 0; k < 2; k++) {
        const p = cmul(a[i], v[k]);
        out[i + k] = [out[i + k][0] + p[0], out[i + k][1] + p[1]];
      }
    }
    a = out;
  }
  return a;
}

/** scipy.signal.butter(N, Wn) low-pass, output="ba" (buttap -> lp2lp_zpk -> bilinear_zpk -> zpk2tf). */
export function butter(N: number, Wn: number): [Arr1, Arr1] {
  const p: Cx[] = [];
  for (let m = -N + 1; m < N; m += 2) {
    const th = (Math.PI * m) / (2 * N);
    p.push([-Math.cos(th), -Math.sin(th)]);
  }
  const fs = 2.0;
  const wo = 2 * fs * Math.tan((Math.PI * Wn) / fs);   // pre-warped
  const pl = p.map(([r, i]): Cx => [wo * r, wo * i]);
  const kl = wo ** N;
  const fs2 = 2.0 * fs;
  const pz = pl.map((q) => cdiv([fs2 + q[0], q[1]], [fs2 - q[0], -q[1]]));
  let prod: Cx = [1, 0];
  pl.forEach((q, i) => { prod = i === 0 ? [fs2 - q[0], -q[1]] : cmul(prod, [fs2 - q[0], -q[1]]); });
  const kz = kl * cdiv([1, 0], prod)[0];
  const zz: Cx[] = Array.from({ length: N }, () => [-1, 0] as Cx);
  const b = polyC(zz).map((v) => kz * v[0]);
  const a = polyC(pz).map((v) => v[0]);   // conjugate pole pairs -> real
  return [b, a];
}

/** Solve A x = B (LU with partial pivoting, like LAPACK gesv). */
function solve(A: Arr2, B: Arr1): Arr1 {
  const n = B.length;
  const M = A.map((r) => r.slice()), y = B.slice();
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[piv][k])) piv = i;
    [M[k], M[piv]] = [M[piv], M[k]];
    [y[k], y[piv]] = [y[piv], y[k]];
    const r = 1.0 / M[k][k];
    for (let i = k + 1; i < n; i++) {
      const l = M[i][k] * r;
      for (let j = k + 1; j < n; j++) M[i][j] -= l * M[k][j];
      y[i] -= l * y[k];
    }
  }
  const x = new Array<number>(n);
  for (let k = n - 1; k >= 0; k--) {
    let s = y[k];
    for (let j = k + 1; j < n; j++) s -= M[k][j] * x[j];
    x[k] = s / M[k][k];
  }
  return x;
}

/** scipy.signal.lfilter_zi: steady state of the step response (a[0] == 1 assumed, as butter returns). */
export function lfilterZi(b: Arr1, a: Arr1): Arr1 {
  const n = Math.max(a.length, b.length);
  const aa = [...a, ...new Array(n - a.length).fill(0)], bb = [...b, ...new Array(n - b.length).fill(0)];
  // IminusA = I - companion(a).T; companion: first row -a[1:]/a[0], ones on the sub-diagonal
  const comp = (i: number, j: number) => (i === 0 ? -aa[j + 1] / aa[0] : i === j + 1 ? 1 : 0);
  const IminusA = Array.from({ length: n - 1 }, (_, i) => Array.from({ length: n - 1 }, (_, j) => (i === j ? 1 : 0) - comp(j, i)));
  const B = bb.slice(1).map((v, i) => v - aa[i + 1] * bb[0]);
  return solve(IminusA, B);
}

/** scipy.signal.lfilter(b, a, x, zi=zi): direct form II transposed (a[0] == 1). */
export function lfilter(b: Arr1, a: Arr1, x: Arr1, zi: Arr1): Arr1 {
  const n = b.length;
  const Z = zi.slice();
  return x.map((xn) => {
    const yn = Z[0] + b[0] * xn;
    for (let i = 0; i < n - 2; i++) Z[i] = Z[i + 1] + xn * b[i + 1] - yn * a[i + 1];
    Z[n - 2] = xn * b[n - 1] - yn * a[n - 1];
    return yn;
  });
}

/** scipy.signal.filtfilt(b, a, x, padtype="odd", padlen=padlen, method="pad") on a 1-D signal. */
export function filtfilt(b: Arr1, a: Arr1, x: Arr1, padlen = 3 * Math.max(a.length, b.length)): Arr1 {
  const n = padlen, L = x.length;
  if (L <= n) throw new Error(`The length of the input vector x must be greater than padlen, which is ${n}.`);
  let ext = x;
  if (n > 0) {
    const left: Arr1 = [], right: Arr1 = [];
    for (let i = n; i >= 1; i--) left.push(2 * x[0] - x[i]);
    for (let i = L - 2; i >= L - n - 1; i--) right.push(2 * x[L - 1] - x[i]);
    ext = [...left, ...x, ...right];
  }
  const zi = lfilterZi(b, a);
  const y = lfilter(b, a, ext, zi.map((z) => z * ext[0]));
  const y0 = y[y.length - 1];
  const yb = lfilter(b, a, y.slice().reverse(), zi.map((z) => z * y0)).reverse();
  return n > 0 ? yb.slice(n, yb.length - n) : yb;
}

// ---------------- pipeline steps ----------------
/** A refined (top-down) pose; structurally compatible with detector.ts's RefinedPose. */
export interface RefinedKps { frame: number; kps: number[][]; kcs: number[] }

/** Dense (T,17,2)/(T,17) arrays over [f0, f1). Refined crop poses win; tracker poses fill holes. */
export function assemble(refined: (RefinedKps | null)[], tracked: Map<number, Detection>, f0: number, f1: number,
  minConf = 0.2): [Arr3, Arr2] {
  const T = f1 - f0;
  const kp: Arr3 = Array.from({ length: T }, () => Array.from({ length: 17 }, () => [0, 0]));
  const kc: Arr2 = Array.from({ length: T }, () => new Array(17).fill(0));
  for (const r of refined) {
    if (!r || r.frame - f0 < 0 || r.frame - f0 >= T) continue;
    const t = r.frame - f0;
    for (let j = 0; j < 17; j++) { kp[t][j] = [f32(r.kps[j][0]), f32(r.kps[j][1])]; kc[t][j] = f32(r.kcs[j]); }
  }
  const k08 = f32(0.8);   // float32 arithmetic, as numpy does on the float32 detector output
  for (const [fr, d] of tracked) {
    const t = fr - f0;
    if (!(t >= 0 && t < T)) continue;
    for (let j = 0; j < 17; j++) {
      const c8 = f32(f32(d.kcs[j]) * k08);
      if (kc[t][j] < Math.min(c8, 0.5)) {
        kp[t][j] = [f32(d.kps[j][0]), f32(d.kps[j][1])];
        kc[t][j] = c8;
      }
    }
  }
  for (const row of kc) for (let j = 0; j < 17; j++) if (row[j] < minConf) row[j] = 0.0;
  return [kp, kc];
}

/** Per-frame bowler size proxy (shoulder-mid to ankle-mid distance / 0.8), robust to missing joints. */
export function bodyHeightPx(kp: Arr3, kc: Arr2): Arr1 {
  const h = kp.map((f) => {
    const dx = (f[5][0] + f[6][0]) / 2 - (f[15][0] + f[16][0]) / 2, dy = (f[5][1] + f[6][1]) / 2 - (f[15][1] + f[16][1]) / 2;
    return Math.sqrt(dx * dx + dy * dy) / 0.8;
  });
  const ok = kc.map((c) => Math.min(c[5], c[6]) > 0 && Math.min(c[15], c[16]) > 0);
  const nOk = ok.filter(Boolean).length;
  if (nOk >= 2) {
    const med = npMedian(h.filter((_, t) => ok[t]));
    return h.map((v, t) => f32(ok[t] ? v : med));
  }
  return h.map(() => 200.0);
}

/** Zero the confidence of isolated spikes (per joint, per axis). */
export function hampel(kp: Arr3, kcIn: Arr2, fps: number, nSigma = 3.0): Arr2 {
  const T = kp.length;
  const w = Math.max(2, pyRound(0.1 * fps));
  const kc = kcIn.map((r) => r.slice());
  const h = bodyHeightPx(kp, kc);
  for (let j = 0; j < 17; j++) {
    if (ARM_JOINTS.has(j)) continue;   // arm joints legitimately move ~0.3 body heights per frame at release
    const v = kc.map((r) => r[j] > 0);
    for (let t = 0; t < T; t++) {
      if (!v[t]) continue;
      const nb: number[] = [];
      for (let i = Math.max(0, t - w); i < Math.min(T, t + w + 1); i++) if (v[i] && i !== t) nb.push(i);
      if (nb.length < 3) continue;
      let out = false;
      for (let c = 0; c < 2; c++) {
        const med = npMedian(nb.map((i) => kp[i][j][c]));
        const mad = npMedian(nb.map((i) => Math.abs(kp[i][j][c] - med))) * 1.4826;
        const thr = Math.max(nSigma * mad, 0.04 * h[t]);
        if (Math.abs(kp[t][j][c] - med) > thr) out = true;
      }
      if (out) kc[t][j] = 0.0;
    }
  }
  return kc;
}

/** Per-chain 2-state Viterbi: choose, per frame, whether the detector's left/right labels are swapped, minimising
 * frame-to-frame keypoint motion (normalised by body height). Returns corrected arrays and the number of frames
 * changed. */
// The checks on a relabelled run: the chain's first joint on each side, and the joints that tie it to the body
// (the shoulders over the hips, the elbows under the shoulders). The legs are not checked: seen side-on the hips and
// shoulders sit on top of each other and say nothing, and a leg flicker there is the commonest thing this repairs.
const ATTACH: Record<string, [number, number, number, number]> = { arm: [5, 6, 11, 12], forearm: [7, 8, 5, 6] };
const ATTACH_MARGIN = 1.25;   // the relabelled tie must be this much longer before the detector is believed over the path

/** (switch for the accuracy loop) `cross`: the check in `wouldCross`. */
export const SWAP = { cross: true, wide: 0.2 };

/** Would exchanging the arms in frames [a, b) turn the shoulders against the hips? From in front or behind the
 * shoulder line cannot run the other way from the hip line. The distance check cannot tell when the shoulders stand
 * well to one side of the hips (a bowler leaning over): both labellings then hang about as far from them. It exchanged
 * two arms read right in the first five frames of a broadcast clip, front-foot landing among them. True when in more
 * than half of the frames the two lines are wide enough to have a direction (`wide` trunk lengths) and as detected run
 * the same way (within 60 degrees), and in none do they run opposite ways as detected. `legSwap`: 1 where the leg
 * chain relabels the hips. */
function wouldCross(kp: Arr3, a: number, b: number, legSwap: number[]): boolean {
  let same = 0;
  for (let t = a; t < b; t++) {
    const [sl, sr] = [kp[t][5], kp[t][6]], [hl, hr] = legSwap[t] === 1 ? [kp[t][12], kp[t][11]] : [kp[t][11], kp[t][12]];
    const sx = sr[0] - sl[0], sy = sr[1] - sl[1], hx = hr[0] - hl[0], hy = hr[1] - hl[1];
    const ls = Math.hypot(sx, sy), lh = Math.hypot(hx, hy), trunk = Math.hypot(sl[0] + sr[0] - hl[0] - hr[0], sl[1] + sr[1] - hl[1] - hr[1]) / 2;
    if (Math.min(ls, lh) < Math.max(1e-6, SWAP.wide * trunk)) continue;
    const c = (sx * hx + sy * hy) / (ls * lh);
    if (c < -0.5) return false;
    if (c > 0.5) same++;
  }
  return same > (b - a) / 2;
}

/** checkAttach: following the smoothest motion is right for a detector that flickers, and wrong when the arms really
 * cross in the picture: a bowler seen from in front turns through the delivery and the arms change sides, and the
 * smoothest path then relabels the wrong arm for a second (a real front-on clip: 31 of 66 frames, the arms drawn
 * crossed, against a much larger model that agreed with the detector). So each relabelled run
 * of the arms is checked against the body: the shoulders against the hips (as the leg chain would label them in those
 * frames, so a detector that mirrors the whole body is still repaired), the elbows against the shoulders. If
 * relabelling hangs the limb clearly further from its own side, the detector was right and the run is left alone. */
export function fixSwaps(kpIn: Arr3, kcIn: Arr2, switchCost = 0.25, checkAttach = false): [Arr3, Arr2, number] {
  const kp = kpIn.map((f) => f.map((p) => p.slice())), kc = kcIn.map((r) => r.slice());
  const T = kp.length;
  if (T < 3) return [kp, kc, 0];
  const h = bodyHeightPx(kp, kc);
  let changed = 0;
  let legStates: number[] = [];
  const chains: [string, [number[], number[]]][] = [...(checkAttach ? [["leg*", CHAINS.leg] as [string, [number[], number[]]]] : []), ...Object.entries(CHAINS)];
  for (const [name, [L, R]] of chains) {
    const idxA = [...L, ...R], idxB = [...R, ...L];
    const ids = (s: number) => (s === 0 ? idxA : idxB);
    const cost: Arr2 = Array.from({ length: T }, () => [0, 0]);
    const back: Arr2 = Array.from({ length: T }, () => [0, 0]);
    for (let t = 1; t < T; t++) {
      for (const s of [0, 1]) {
        const ia = ids(s);
        let best = Infinity, arg = 0;
        for (const sp of [0, 1]) {
          const ib = ids(sp);
          let ws = 0, num = 0;
          for (let k = 0; k < ia.length; k++) ws += Math.min(kc[t][ia[k]], kc[t - 1][ib[k]]);
          let d = 0.0;
          if (!(ws < 1e-3)) {
            for (let k = 0; k < ia.length; k++) {
              const p = kp[t][ia[k]], q = kp[t - 1][ib[k]];
              const dx = p[0] - q[0], dy = p[1] - q[1];
              num += Math.sqrt(dx * dx + dy * dy) * Math.min(kc[t][ia[k]], kc[t - 1][ib[k]]);
            }
            d = num / ws / Math.max(h[t], 1.0);
          }
          const total = cost[t - 1][sp] + d + (s !== sp ? switchCost : 0.0);
          if (total < best) { best = total; arg = sp; }
        }
        cost[t][s] = best;
        back[t][s] = arg;
      }
    }
    // anchor: the globally cheaper path; prefer "as detected" on ties
    let s = cost[T - 1][0] + 0.0 <= cost[T - 1][1] + 1e-6 ? 0 : 1;
    const states = new Array<number>(T).fill(0);
    for (let t = T - 1; t >= 0; t--) { states[t] = s; s = back[t][s]; }
    // never flip the majority labelling: if most frames are "swapped", the detector labels are consistent
    const flip = states.reduce((a, v) => a + v, 0) / T > 0.5;
    if (flip) for (let t = 0; t < T; t++) states[t] = 1 - states[t];
    if (name === "leg*") { legStates = states; continue; }   // only to know how the legs will be labelled when the arms are checked
    const tie = checkAttach ? ATTACH[name] : undefined;
    if (tie) {
      const [jl, jr, al, ar] = tie;
      const dist = (t: number, a: number, b: number) => Math.hypot(kp[t][a][0] - kp[t][b][0], kp[t][a][1] - kp[t][b][1]);
      for (let t = 0; t < T;) {
        if (!states[t]) { t++; continue; }
        let e = t;
        while (e < T && states[e]) e++;
        const asIs: number[] = [], swapped: number[] = [];
        for (let k = t; k < e; k++) {
          const flip = name === "arm" && legStates[k] === 1, pl = flip ? ar : al, pr = flip ? al : ar;
          asIs.push(dist(k, jl, pl) + dist(k, jr, pr)); swapped.push(dist(k, jr, pl) + dist(k, jl, pr));
        }
        // (and with the hips out of the picture, a close-up, there is nothing to check a long run against: over four
        // frames or more the detector is believed. A broadcast close-up had its arms exchanged for its first five
        // frames that way. A flicker of a frame or two is still repaired.)
        const anchorSeen = npMedian(Array.from({ length: e - t }, (_, i) => Math.min(kc[t + i][al], kc[t + i][ar])));
        const crossed = SWAP.cross && name === "arm" && wouldCross(kp, t, e, legStates);
        if (crossed || npMedian(swapped) > ATTACH_MARGIN * npMedian(asIs) || (anchorSeen < 0.2 && e - t >= 4)) for (let k = t; k < e; k++) states[k] = 0;
        t = e;
      }
    }
    for (let t = 0; t < T; t++) {
      if (states[t] === 0) continue;
      const pts = idxB.map((j) => kp[t][j].slice()), cs = idxB.map((j) => kc[t][j]);
      idxA.forEach((j, k) => { kp[t][j] = pts[k]; kc[t][j] = cs[k]; });
      changed += 1;
    }
  }
  return [kp, kc, changed];
}

/** Akima-interpolate gaps; interpolated samples get confidence 0.15 (short gaps) or 0.05 (long). */
export function interpolateGaps(kpIn: Arr3, kcIn: Arr2, fps: number, maxGapS = 0.25): [Arr3, Arr2] {
  const kp = kpIn.map((f) => f.map((p) => p.slice())), kc = kcIn.map((r) => r.slice());
  const T = kp.length;
  const t = Array.from({ length: T }, (_, i) => i);
  const maxGap = Math.max(1, pyRound(maxGapS * fps));
  for (let j = 0; j < 17; j++) {
    const v = kc.map((r) => r[j] > 0);
    const tv = t.filter((i) => v[i]);
    if (tv.length < 2) continue;
    const xv = tv.map((i) => kp[i][j][0]), yv = tv.map((i) => kp[i][j][1]);
    let xs: Arr1, ys: Arr1;
    if (tv.length >= 3) {
      xs = akima1d(tv, xv)(t); ys = akima1d(tv, yv)(t);
      const xl = npInterp(t, tv, xv), yl = npInterp(t, tv, yv);
      xs = xs.map((x, i) => (Number.isNaN(x) ? xl[i] : x));
      ys = ys.map((y, i) => (Number.isNaN(y) ? yl[i] : y));
    } else {
      xs = npInterp(t, tv, xv); ys = npInterp(t, tv, yv);
    }
    // gap lengths
    const gapLen = new Array<number>(T).fill(0);
    for (let i = 0; i < T;) {
      if (!v[i]) {
        let k = i;
        while (k < T && !v[k]) k++;
        for (let q = i; q < k; q++) gapLen[q] = k - i;
        i = k;
      } else i++;
    }
    for (let i = 0; i < T; i++) {
      if (v[i]) continue;
      kp[i][j] = [xs[i], ys[i]];
      kc[i][j] = gapLen[i] <= maxGap ? 0.15 : 0.05;
    }
  }
  return [kp, kc];
}

/** Zero-lag Butterworth along axis 0 of a (T,J,2) array (Winter's correction for the double pass). */
export function butterSmooth(x: Arr3, fps: number, cutoffHz: number, order = 4): Arr3 {
  const copy = () => x.map((f) => f.map((p) => p.slice()));
  if (x.length < 3 * (order + 1) + 1) return copy();
  const nyq = fps / 2.0;
  const corrected = cutoffHz / 0.802;   // filtfilt doubles the order; keep the -3 dB point at cutoff_hz
  if (corrected >= nyq * 0.95) return copy();
  const [b, a] = butter(Math.floor(order / 2), corrected / nyq);
  const pad = Math.min(x.length - 1, 3 * Math.max(a.length, b.length));
  const out = copy();
  const J = x[0].length;
  for (let j = 0; j < J; j++) {
    for (let c = 0; c < x[0][j].length; c++) {
      const y = filtfilt(b, a, x.map((f) => f[j][c]), pad);
      y.forEach((v, t) => { out[t][j][c] = v; });
    }
  }
  return out;
}

/**
 * An arm the model has lost. When a forearm or upper arm goes behind the body the model still returns a point for
 * the elbow and the wrist, but says so in its confidence, and the point is no longer the joint: against rendered
 * deliveries a wrist given under 0.65 is typically 10 to 70 cm from the real one (over 0.8: 1 to 2 cm), and a lost
 * wrist is often put on the other arm's wrist. Such a joint is not believed. Its limb (upper arm from the shoulder,
 * forearm from the elbow) is carried across the doubtful stretch instead, turning and changing length evenly from
 * where it was last seen to where it is next seen, or held as last seen when the clip ends first.
 * `sides`: which arms to mend (0 left, 1 right); `lost` (optional) is filled with the frames replaced, per joint.
 */
export function mendLostArms(kp: Arr3, kc: Arr2, fps: number, sides: number[] = [0, 1], lost?: boolean[][]): Arr3 {
  const T = kp.length, out = kp.map((f) => f.map((p) => p.slice()));
  if (T < 3) return out;
  const hs = bodyHeightPx(kp, kc).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b), body = hs.length ? hs[hs.length >> 1] : 0;
  if (!(body > 0)) return out;
  const LOW = MEND.low, near = MEND.dup * body;
  const ARMS = [[5, 7, 9], [6, 8, 10]];
  for (const sd of sides) {
    const [, el, wr] = ARMS[sd], [, elO, wrO] = ARMS[1 - sd];
    // put on the other arm's joint, which the model is surer of
    const dup = (t: number, j: number, jo: number) => kc[t][j] < Math.min(LOW, MEND.dupConf) && kc[t][jo] > kc[t][j] && Math.hypot(kp[t][j][0] - kp[t][jo][0], kp[t][j][1] - kp[t][jo][1]) < near;
    const isDup = (t: number, j: number) => dup(t, j, j === el ? elO : wrO);
    const doubt = (t: number, j: number, jo: number) => kc[t][j] < LOW || dup(t, j, jo);
    let dE = Array.from({ length: T }, (_, t) => doubt(t, el, elO)), dW = Array.from({ length: T }, (_, t) => doubt(t, wr, wrO));
    // a frame or two believed between doubtful ones is part of the same loss
    const close = (d: boolean[]) => { const g = Math.max(1, Math.round(MEND.joinS * fps)), o = d.slice(); let last = -1e9; for (let t = 0; t < T; t++) { if (d[t]) { if (t - last - 1 <= g && last >= 0) for (let q = last + 1; q < t; q++) o[q] = true; last = t; } } return o; };
    dE = close(dE); dW = close(dW);
    const carry = (parent: number, j: number, d: boolean[]) => {
      for (let t = 0; t < T;) {
        if (!d[t]) { t++; continue; }
        let b = t; while (b < T && d[b]) b++;
        const a = t - 1;   // last good frame before, first good frame after: a, b
        // A long stretch is left as the model gave it unless the joint sat on the other arm's for a good part of it: a
        // straight carry is a fair guess for a tenth of a second, not for half a second of a moving arm, and on real
        // footage (blur, compression) the model is often unsure of a joint it has placed well.
        let nd = 0; for (let q = t; q < b; q++) if (isDup(q, j)) nd++;
        const open = a < 0 || b >= T;
        if (nd < MEND.dupFrac * (b - t) && (b - t > Math.max(1, Math.round(MEND.maxS * fps)) || open)) { t = b; continue; }
        const rel = (q: number) => [kp[q][j][0] - out[q][parent][0], kp[q][j][1] - out[q][parent][1]];
        const ra = a >= 0 ? rel(a) : null, rb = b < T ? rel(b) : null;
        if (ra || rb) {
          const A0 = ra ?? rb!, B0 = rb ?? ra!;
          const la = Math.hypot(A0[0], A0[1]), lb = Math.hypot(B0[0], B0[1]);
          const aa = Math.atan2(A0[1], A0[0]); let ab = Math.atan2(B0[1], B0[0]);
          while (ab - aa > Math.PI) ab -= 2 * Math.PI; while (ab - aa < -Math.PI) ab += 2 * Math.PI;
          for (let q = t; q < b; q++) {
            const u = ra && rb ? (q - a) / (b - a) : 0;
            let rx: number, ry: number;
            if (MEND.path === "polar") { const ang = aa + (ab - aa) * u, len = la + (lb - la) * u; rx = len * Math.cos(ang); ry = len * Math.sin(ang); }
            else if (MEND.path === "line" || !(ra && rb)) { rx = A0[0] + (B0[0] - A0[0]) * u; ry = A0[1] + (B0[1] - A0[1]) * u; }
            else {
              // a curve through both ends that leaves and arrives as the limb was moving there (when the frame beyond each end was seen)
              const n = b - a, va = a >= 1 && !d[a - 1] ? rel(a).map((v, k) => (v - rel(a - 1)[k]) * n) : [B0[0] - A0[0], B0[1] - A0[1]];
              const vb = b + 1 < T && !d[b + 1] ? rel(b + 1).map((v, k) => (v - rel(b)[k]) * n) : [B0[0] - A0[0], B0[1] - A0[1]];
              const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
              rx = h00 * A0[0] + h10 * va[0] + h01 * B0[0] + h11 * vb[0]; ry = h00 * A0[1] + h10 * va[1] + h01 * B0[1] + h11 * vb[1];
            }
            const cx = out[q][parent][0] + rx, cy = out[q][parent][1] + ry;
            // how far the model's own point is still believed: not at all at `floor` and under, or on the other arm's joint
            const w = isDup(q, j) ? 0 : Math.max(0, Math.min(1, (kc[q][j] - MEND.floor) / Math.max(1e-6, LOW - MEND.floor)));
            out[q][j] = [cx + w * (kp[q][j][0] - cx), cy + w * (kp[q][j][1] - cy)];
            if (lost) lost[q][j] = true;
          }
        }
        t = b;
      }
    };
    carry(ARMS[sd][0], el, dE);
    carry(MEND.wristFrom === "elbow" ? el : ARMS[sd][0], wr, dW);
  }
  return out;
}
/** Settings of mendLostArms (changed only by the accuracy loop's experiments).
 * `on` is false: the joints are NOT moved. Blind judging of 79 real frames by eye (the carried point against the pose
 * model's own, lettered at random) preferred the pose model's 25 times to 7 where it could tell: on real footage a
 * joint the model is unsure of is still usually nearer the truth than a straight line carried across it. The
 * function now only marks which frames it would not have believed, and those are drawn dashed. */
export const MEND = { low: 0.55, floor: 0.55, maxS: 0.12, dupFrac: 0.34, dup: 0.07, dupConf: 0.8, joinS: 0.035, on: false, fig: true, figConf: 0.75, wristFrom: "shoulder" as "shoulder" | "elbow", path: "line" as "curve" | "line" | "polar" };

/**
 * An arm joint misread for one frame: put back between its neighbours. The outlier filter above leaves the arms
 * alone, because a bowling arm really does move a third of the body's height in a frame; but then one bad wrist near
 * the top of the delivery is smeared by the smoothing over the frames either side, and the top of the arm's swing
 * reads lower and later than it was (at 120 frames a second, by two frames). What tells a misreading from the swing
 * is how far a turning arm can be from the midpoint of the frames either side of it: an arm's length times
 * (1 - cos of the turn in one frame), at the fastest an arm turns. At 120 frames a second that is a few centimetres,
 * and a wrist half a metre off is a misreading; at 30 it is nearly the whole arm, and nothing is touched.
 */
export function fixArmGlitches(kp: Arr3, kc: Arr2, fps: number): Arr3 {
  const T = kp.length, out = kp.map((f) => f.map((p) => p.slice()));
  if (fps < 45) return out;   // at 25 to 30 frames a second one frame up and back down again can be the delivery itself
  const turn = Math.min(Math.PI / 2, (2600 * Math.PI / 180) / Math.max(1, fps));
  const hs = bodyHeightPx(kp, kc).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b), body = hs.length ? hs[hs.length >> 1] : 0;
  if (!(body > 0)) return out;
  const lim = Math.max(1.5 * 0.4 * body * (1 - Math.cos(turn)), 0.05 * body);
  for (const j of ARM_JOINTS) {
    for (let t = 1; t < T - 1; t++) {
      const a = kp[t - 1][j], b = kp[t + 1][j], q = kp[t][j];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const d = Math.hypot(q[0] - mx, q[1] - my), span = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // (the neighbours themselves must agree with each other: two bad frames in a row are not mended from each other)
      if (d > lim && d > 0.75 * span && span < 2 * lim + 0.15 * body) out[t][j] = [mx, my];
    }
  }
  return out;
}

/** Trunk/legs ~ 8 Hz, arms ~ 12 Hz (capped below Nyquist). Fast bowling arm is left sharper. */
export function smoothKeypoints(kp: Arr3, fps: number): Arr3 {
  const body = Array.from({ length: 17 }, (_, j) => j).filter((j) => !ARM_JOINTS.has(j));
  const arms = [...ARM_JOINTS].sort((p, q) => p - q);
  const out = kp.map((f) => f.map((p) => p.slice()));
  const put = (js: number[], cutoff: number) => {
    const y = butterSmooth(kp.map((f) => js.map((j) => f[j])), fps, cutoff);
    y.forEach((f, t) => js.forEach((j, k) => { out[t][j] = f[k]; }));
  };
  put(body, Math.min(8.0, 0.3 * fps));
  put(arms, Math.min(12.0, 0.4 * fps));
  return out.map((f) => f.map((p) => p.map(f32)));
}

const d2 = (p: number[], q: number[]): number => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** The clip's own measures, for telling a limb misread: the trunk's length `TL`, a long forearm among those surely
 * seen `F0`, and the bowler's size at each frame against the clip's middle size `r`. Null when no trunk is seen. */
function clipMeasures(kp: Arr3, kc: Arr2, fps: number): { TL: number; F0: number; r: number[] } | null {
  const T = kp.length, d = d2;
  const at = (v: number[], q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
  // the clip's own measures: the trunk's length, and a long forearm among those surely seen
  // (and the bowler's size at each frame against the clip's middle size, `r`: from behind he shrinks to a third as he
  // runs away, a broadcast camera zooms, and one length for the whole clip called ordinary forearms long where he was
  // large and let a wrist three forearms out pass where he was small. The size is the trunk, or the longer leg where
  // that says more (a trunk bent towards the camera at the release is short in the picture; 0.6 of thigh and shin is
  // a trunk), taken as the median over 0.3 s either side.)
  const tl: number[] = [], fa: number[] = [], size = new Array<number>(T).fill(NaN);
  const trunkAt = (t: number) => d([(kp[t][5][0] + kp[t][6][0]) / 2, (kp[t][5][1] + kp[t][6][1]) / 2], [(kp[t][11][0] + kp[t][12][0]) / 2, (kp[t][11][1] + kp[t][12][1]) / 2]);
  for (let t = 0; t < T; t++) {
    const p = kp[t], c = kc[t];
    let v = 0;
    if (Math.min(c[5], c[6], c[11], c[12]) >= 0.5) { v = trunkAt(t); tl.push(v); }
    for (const [h, k, a] of [[11, 13, 15], [12, 14, 16]]) if (Math.min(c[h], c[k], c[a]) >= 0.5) v = Math.max(v, 0.6 * (d(p[h], p[k]) + d(p[k], p[a])));
    if (v > 0) size[t] = v;
  }
  tl.sort((a, b) => a - b);
  const TL = tl.length ? at(tl, 0.5) : 0;
  if (!(TL > 0)) return null;
  const r = new Array<number>(T).fill(1);
  if (IMPL.local) {
    const all = size.filter((v) => v > 0).sort((a, b) => a - b), mid = all.length ? at(all, 0.5) : 0, w = Math.max(2, Math.round(0.3 * fps));
    if (mid > 0) for (let t = 0; t < T; t++) {
      const near = size.slice(Math.max(0, t - w), t + w + 1).filter((v) => v > 0).sort((a, b) => a - b);
      if (near.length >= 3) r[t] = Math.min(2.5, Math.max(0.4, at(near, 0.5) / mid));
    }
  }
  for (let t = 0; t < T; t++) for (const [e, w] of [[7, 9], [8, 10]]) if (Math.min(kc[t][e], kc[t][w]) >= 0.8) fa.push(d(kp[t][e], kp[t][w]) / r[t]);
  fa.sort((a, b) => a - b);
  const F0 = fa.length >= 5 ? at(fa, 0.9) : 0.6 * TL;
  return { TL, F0, r };
}

/**
 * A non-bowling arm drawn where an arm cannot be. Two things the joints themselves give away, whatever confidence
 * the model put on them (by eye on 435 frames of 34 real clips a wrist given 0.55 to 0.85 was wrong one time in
 * eight, and 15 of the 42 wrong arms were drawn as seen):
 *  - `long`: the forearm is far longer than any forearm the clip shows when both its ends are surely seen. A picture
 *    can shorten a bone, never lengthen it; the elbow is on a knee, or the wrist on the other hand (16 frames
 *    flagged at 1.6 times, all 16 wrong).
 *  - `copy`: one hand read twice. With the front arm pulled down in front of the chest and the camera behind, the
 *    model walks its wrist across the back onto the bowling arm. Only once the hands have parted after `from` (back-
 *    foot landing) and up to the release (in the gather and the follow-through two hands really are together, and in
 *    the run-up they pass each other), only when the model is less than
 *    sure of this wrist, and only when it is the less sure of the two (or its forearm is long as well): where the
 *    bowling forearm is itself too long, the bowling wrist is the copy and this arm is left alone.
 * `kp`: the joints as the model read them (not smoothed), `nb`: the non-bowling arm (0 left, 1 right), `br`: the
 * release frame, `from`: the frame before back-foot landing, `to`: two frames after the follow-through (both rules
 * were measured between those and are not used outside them: in the run-up nobody has looked). Returns the frames each rule flags; `like`: frames not
 * flagged that look enough like either fault, at any moment of the clip, to be the same misreading when they stand
 * beside a flagged one; `doubt`: frames the arm should not be placed by (as `like`, and any frame with the wrist on
 * the bowling arm, however sure the model: the hands may really be together there, but an arm carried towards it
 * ends on the bowling arm); and `fore`, the clip's long forearm in pixels. Nothing is moved here.
 */
export function armImplausible(kp: Arr3, kc: Arr2, nb: 0 | 1, from: number, br: number | null, to: number, fps: number): { long: boolean[]; copy: boolean[]; like: boolean[]; doubt: boolean[]; fore: number } {
  const T = kp.length, long = new Array<boolean>(T).fill(false), copy = new Array<boolean>(T).fill(false), like = new Array<boolean>(T).fill(false), doubt = new Array<boolean>(T).fill(false);
  if (!IMPL.on || T < 3) return { long, copy, like, doubt, fore: 0 };
  const [, el, wr] = nb === 0 ? [5, 7, 9] : [6, 8, 10], [, elB, wrB] = nb === 0 ? [6, 8, 10] : [5, 7, 9];
  const m = clipMeasures(kp, kc, fps);
  if (!m) return { long, copy, like, doubt, fore: 0 };
  const { TL, F0, r } = m, d = d2;
  let parted = false;
  const weak = new Array<boolean>(T).fill(false);
  const last = br === null ? -1 : br + Math.max(1, Math.round(IMPL.afterS * fps));
  for (let t = 0; t < T; t++) {
    const p = kp[t], c = kc[t], fore = d(p[el], p[wr]), F = F0 * r[t], TLt = TL * r[t];
    long[t] = t >= from && t <= to && fore > IMPL.long * F;
    const near = parted && t <= last && c[wr] < IMPL.conf && Math.min(d(p[wr], p[wrB]), d(p[wr], p[elB])) < IMPL.near * TLt && d(p[elB], p[wrB]) <= IMPL.bowlSane * F;
    weak[t] = near;
    const by = Math.min(d(p[wr], p[wrB]), d(p[wr], p[elB])) < IMPL.near * TLt;
    // (a bowling forearm far too long is the bowling wrist misread, not this one sitting on it: a flagged span is not
    // grown through such a frame)
    const sane = !IMPL.likeSane || d(p[elB], p[wrB]) <= IMPL.bowlSane * F;
    like[t] = sane && (IMPL.likeLong ? fore > IMPL.ownLong * F || (by && c[wr] < IMPL.conf) : by && c[wr] < IMPL.conf);
    doubt[t] = fore > IMPL.ownLong * F || by;
    if (near && (c[wr] < c[wrB] || fore > IMPL.ownLong * F)) copy[t] = true;
    if (t >= from && d(p[wr], p[wrB]) > IMPL.apart * TLt) parted = true;
  }
  // (the frame beside one flagged, itself on the bowling arm but with the model the surer of this wrist, is the same misreading)
  if (IMPL.beside) { const c0 = copy.slice(), l0 = long.slice(); for (let t = 0; t < T; t++) if (weak[t] && !c0[t] && ((t > 0 && (c0[t - 1] || l0[t - 1])) || (t + 1 < T && (c0[t + 1] || l0[t + 1])))) copy[t] = true; }
  return { long, copy, like, doubt, fore: F0 };
}
/** Settings of armImplausible (lengths in the clip's long forearm, distances in trunk lengths). */
export const IMPL = { on: true, long: 1.6, near: 0.25, conf: 0.8, bowlSane: 1.4, ownLong: 1.3, apart: 1.0, afterS: 0.034, beside: true, grow: true, likeLong: false, local: true, likeSane: true };

/**
 * Forearms not to be shown as a reading, of either arm: the wrist is not believed. Nothing is moved, and nothing
 * measured changes; these forearms are drawn dashed, as estimates. By eye on 1,466 arm-frames of 35 real clips the
 * four signs together caught 27 of the 83 wrong arms drawn as seen, and 5 of the 1,180 right ones:
 *  - the bowling wrist on the other arm's wrist or elbow just after the release (`copyS`), with the model less than
 *    sure of it and surer of the other: the hand is hidden behind the body and is read on the one that shows. Only
 *    then: in the gather the hands really meet, and later in the follow-through they do again.
 *  - the smoothed wrist more than `pull` forearms from the wrist as read: one of the frames around it is misread.
 *  - a wrist that jumps away for one frame, `jump` forearms from the middle of the frames either side and further
 *    than those two are from each other, unless the model is sure of it (on other copies of the clips every one under
 *    0.81 that could be told was a misreading; the ones over 0.9 were a hand read right). Of two such frames in a row only the one the model is less sure of: the
 *    other jumps because its neighbour did.
 *  - the two wrists exchanged but not the elbows (fixSwaps moves whole chains and cannot see it): exchanging them back
 *    saves `swap` trunk lengths of movement since the last frame and makes the two forearms shorter together.
 * `kp`: the joints as read, `drawn`: as smoothed, `bowl`: the bowling arm (0 left, 1 right), `br`: the release frame.
 */
export function wristMisread(kp: Arr3, drawn: Arr3, kc: Arr2, bowl: 0 | 1, br: number, fps: number): { other: boolean[]; bowling: boolean[] } {
  const T = kp.length, out = [new Array<boolean>(T).fill(false), new Array<boolean>(T).fill(false)];   // left, right
  const res = { other: out[1 - bowl], bowling: out[bowl] };
  const m = WRIST.on && T >= 3 ? clipMeasures(kp, kc, fps) : null;
  if (!m) return res;
  const ARM = [[5, 7, 9], [6, 8, 10]], [, , wrB] = ARM[bowl], [, elO, wrO] = ARM[1 - bowl];
  const jumps = ARM.map(([sh, , wr]) => Array.from({ length: T }, (_, t) => {
    if (t < 1 || t + 1 >= T) return false;
    const [a, q, b] = [t - 1, t, t + 1].map((u) => [kp[u][wr][0] - kp[u][sh][0], kp[u][wr][1] - kp[u][sh][1]]);
    const off = d2(q, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    return kc[t][wr] < WRIST.jumpConf && off > WRIST.jump * m.F0 * m.r[t] && off > d2(a, b);
  }));
  const last = br + Math.max(1, Math.round(WRIST.copyS * fps));
  for (let t = 0; t < T; t++) {
    const p = kp[t], c = kc[t], F = m.F0 * m.r[t], TL = m.TL * m.r[t];
    ARM.forEach(([, , wr], a) => {
      const surer = (u: number) => u >= 0 && u < T && jumps[a][u] && kc[u][wr] < c[wr];   // (the neighbour is the misread one)
      if (d2(p[wr], drawn[t][wr]) > WRIST.pull * F || (jumps[a][t] && !surer(t - 1) && !surer(t + 1))) out[a][t] = true;
    });
    if (t > br && t <= last && c[wrB] < Math.min(IMPL.conf, c[wrO]) && Math.min(d2(p[wrB], p[wrO]), d2(p[wrB], p[elO])) < IMPL.near * TL
      && d2(p[elO], p[wrO]) <= IMPL.bowlSane * F) out[bowl][t] = true;
    if (t > 0) {
      const q = kp[t - 1], [l, r] = [p[9], p[10]];
      const saved = d2(l, q[9]) + d2(r, q[10]) - d2(r, q[9]) - d2(l, q[10]);
      if (saved > WRIST.swap * TL && d2(r, p[7]) + d2(l, p[8]) < d2(l, p[7]) + d2(r, p[8])) out[0][t] = out[1][t] = true;
    }
  }
  return res;
}
/** Settings of wristMisread (`pull` and `jump` in the clip's long forearm, `swap` in trunk lengths, `copyS` in seconds). */
export const WRIST = { on: true, copyS: 0.2, pull: 0.7, jump: 1.5, jumpConf: 0.9, swap: 0.3 };
