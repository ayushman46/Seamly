/**
 * Delivery events, bowling arm and camera view (port of backend/bowlnet/events.py).
 *
 * Monocular depth is the least reliable quantity, so every event is detected from *image-plane* signals that are
 * observable from any viewpoint, with 3D only used as a tie-breaker:
 *  - ball release (BR): the bowling wrist's final upswing - after the arm's last low point behind the body, the frame
 *    where the wrist reaches its highest point relative to the shoulder; refined towards peak arm angular speed at
 *    high frame rates.
 *  - upper-arm horizontal (UAH): the elbow rises through shoulder height during that upswing.
 *  - foot contacts (BFC/FFC): a planted foot is stationary in the world, hence stationary in camera-motion-stabilised
 *    image coordinates. Contact = onset of ankle stationarity. Zeni et al. (2008) pelvis-relative foot position is a
 *    secondary cue for side-on views.
 * Candidates are solved jointly with timing priors from 92 bowlers (Andrews 2024):
 * BFC->FFC 197 +/- 59 ms, FFC->BR 126 +/- 37 ms; ordering BFC < FFC < BR.
 */
import type { Arr1, Arr2, Arr3 } from "./nd";
import { cross, dot } from "./nd";
import { npMedian, uniformFilter1dScipy } from "./pose2d";
import { L_SH, L_WR, PELVIS, R_HIP, L_HIP, R_SH, R_WR } from "./types";
import type { Arm, EventKey, Events, Side, ViewInfo } from "./types";
import { round } from "./util";

/** Leave out a foot landing or follow-through that typical timing puts outside the clip (see detectEvents). */
export const CLAMPED = { drop: true };
export const BFC_FFC_MS: [number, number] = [197.0, 59.0];
export const FFC_BR_MS: [number, number] = [126.0, 37.0];
/** How long before the back foot stops moving it first touches the ground (seconds); see detectEvents. */
export let BFC_TOUCH_LEAD_S = 0.07;
/** (for the accuracy loop's experiments) */
export function setBfcTouchLead(s: number): void { BFC_TOUCH_LEAD_S = s; }

// ---------------- numpy-exact helpers ----------------
/** np.degrees / np.radians (x * (180 / pi), as numpy computes them). */
export const degrees = (x: number): number => x * (180.0 / Math.PI);
export const radians = (x: number): number => x * (Math.PI / 180.0);
/** np.sign (0 -> 0, NaN -> NaN; never -0). */
export const npSign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : v === 0 ? 0 : NaN);
/** np.clip on a scalar (lo > hi gives hi, like numpy). */
export const npClip = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
/** np.mod / Python % on floats (result takes the divisor's sign). */
export function pyMod(a: number, b: number): number {
  let m = a % b;
  if (m !== 0 && (b < 0) !== (m < 0)) m += b;
  return m;
}
/** kinematics.unit: v / max(|v|, 1e-9). */
export function unitK(v: number[]): number[] {
  const n = Math.sqrt(dot(v, v));
  const d = Math.max(n, 1e-9);
  return v.map((x) => x / d);
}
const norm2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);
const amaxN = (a: Arr1): number => a.reduce((m, v) => (v > m || Number.isNaN(v) ? v : m), -Infinity);
const aminN = (a: Arr1): number => a.reduce((m, v) => (v < m || Number.isNaN(v) ? v : m), Infinity);
const meanN = (a: Arr1): number => a.reduce((s, v) => s + v, 0) / a.length;
/** np.percentile(a, q), linear method, with numpy's lerp arithmetic. */
export function npPercentile(a: Arr1, q: number): number {
  const n = a.length;
  if (!n || a.some((v) => Number.isNaN(v))) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  const vi = (n - 1) * (q / 100);
  const lo = vi >= n - 1 ? n - 1 : Math.floor(vi), hi = vi >= n - 1 ? n - 1 : lo + 1;
  const t = vi - Math.floor(vi);
  const d = s[hi] - s[lo];
  return t >= 0.5 ? s[hi] - d * (1 - t) : s[lo] + d * t;
}
/** Python's built-in max(range, key=f): first maximal element. */
function argmaxBy(lo: number, hi: number, key: (t: number) => number): number {
  let best = lo;
  for (let t = lo + 1; t < hi; t++) if (key(t) > key(best)) best = t;
  return best;
}
/** w (n-1 rates between frames) -> n per-frame values: ends kept, interior averaged. */
function endsAvg(w: Arr1): Arr1 {
  const out = [w[0]];
  for (let i = 1; i < w.length; i++) out.push((w[i] + w[i - 1]) / 2);
  out.push(w[w.length - 1]);
  return out;
}
/** np.unwrap (period 2 pi), numpy's exact arithmetic. */
export function unwrap(p: Arr1): Arr1 {
  const hiI = Math.PI, loI = -Math.PI, period = 2 * Math.PI;
  const out = p.slice();
  let cum = 0;
  for (let i = 1; i < p.length; i++) {
    const dd = p[i] - p[i - 1];
    let ddmod = pyMod(dd - loI, period) + loI;
    if (ddmod === loI && dd > 0) ddmod = hiI;
    let ph = ddmod - dd;
    if (Math.abs(dd) < Math.PI) ph = 0;
    cum += ph;
    out[i] = p[i] + cum;
  }
  return out;
}
/** np.gradient along axis 0 (edge_order=1) of a (T,2) array. */
function gradient2(p: Arr2): Arr2 {
  const T = p.length;
  return p.map((_, t) => {
    if (t === 0) return [p[1][0] - p[0][0], p[1][1] - p[0][1]];
    if (t === T - 1) return [p[t][0] - p[t - 1][0], p[t][1] - p[t - 1][1]];
    return [(p[t + 1][0] - p[t - 1][0]) / 2.0, (p[t + 1][1] - p[t - 1][1]) / 2.0];
  });
}

// ---------------- camera stabilisation ----------------
type M3 = number[][];
const matmul3 = (A: M3, B: M3): M3 =>
  A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
function inv3(M: M3): M3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = M;
  const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g;
  const det = a * A + b * B + c * Cc;
  return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [Cc / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
}

/** Map per-frame image points into frame `ref`'s pixel coordinates using camera motion.
 * motions[t] (2x3) maps frame t-1 pixels -> frame t pixels. */
export function stabilise(kp: Arr3, motions: Arr3, ref: number): Arr3 {
  const T = kp.length;
  const H: M3[] = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  for (let t = 1; t < T; t++) H.push(matmul3([motions[t][0], motions[t][1], [0, 0, 1]], H[t - 1]));   // frame 0 -> t
  const Hr = H[ref];
  return kp.map((fr, t) => {
    const G = matmul3(Hr, inv3(H[t]));   // frame t -> frame ref
    return fr.map(([x, y]) => [x * G[0][0] + y * G[0][1] + G[0][2], x * G[1][0] + y * G[1][1] + G[1][2]]);
  });
}

// ---------------- arm signals ----------------
export function armAngularSpeed(P: Arr3, sh: number, wr: number, fps: number): Arr1 {
  const a = P.map((f) => unitK([f[wr][0] - f[sh][0], f[wr][1] - f[sh][1], f[wr][2] - f[sh][2]]));
  if (a.length < 2) return new Array(a.length).fill(0);
  const w: Arr1 = [];
  for (let i = 1; i < a.length; i++) {
    const d = npClip(a[i][0] * a[i - 1][0] + a[i][1] * a[i - 1][1] + a[i][2] * a[i - 1][2], -1, 1);
    w.push(degrees(Math.acos(d)) * fps);
  }
  return endsAvg(w);
}

export function armSpeed2d(kp: Arr3, sh: number, wr: number, fps: number): Arr1 {
  const a = unwrap(kp.map((f) => Math.atan2(f[wr][1] - f[sh][1], f[wr][0] - f[sh][0])));
  const w: Arr1 = [];
  for (let i = 1; i < a.length; i++) w.push(degrees(Math.abs(a[i] - a[i - 1])) * fps);
  return w.length ? endsAvg(w) : new Array(kp.length).fill(0);
}

/** Height of the wrist above the shoulder in arm lengths (image y is down).
 *  The arm's length in the picture is averaged over nine frames, or 0.3 s where `fps` is given and that is longer:
 *  at 120 frames a second nine frames is 0.075 s, and an elbow misread for that long as the arm comes over (it is
 *  behind the head from the back) stretched the arm and halved the lift for the whole of the rise. */
export function wristLift(kp: Arr3, sh: number, el: number, wr: number, fps = 30): Arr1 {
  const arm = kp.map((f) => norm2(f[el][0] - f[sh][0], f[el][1] - f[sh][1]) + norm2(f[wr][0] - f[el][0], f[wr][1] - f[el][1]));
  const armS = uniformFilter1dScipy(arm, Math.min(arm.length, Math.max(9, Math.round(0.3 * fps)))).map((v) => Math.max(v, 1.0));
  return kp.map((f, t) => (f[sh][1] - f[wr][1]) / armS[t]);
}

/** Vote: (1) which arm makes the fast final upswing to the highest point, (2) 2D angular speed,
 * (3) 3D angular speed, (4) the tracker-level sweep hint. kc is unused (kept for the Python signature). */
/** Every rise of a wrist from below its shoulder to a peak above it, with what follows: [low frame, top frame,
 * rise, fall after the top] in arm lengths. The fall is measured over the next 0.15 s. */
export function upswings(lift: Arr1, lo: number, hi: number, fps: number): [number, number, number, number][] {
  const T = lift.length, riseWin = Math.max(3, Math.trunc(0.3 * fps)), out: [number, number, number, number][] = [];
  // (where the wrist tops out is what has to be between the two frames: a rise that began before `lo` and tops out
  // after it is as much in the window as any. A phone clip's first scan put its window two frames after the top of
  // the bowling arm's swing, and with the rise's start asked for inside it the delivery itself was thrown away.)
  // (and a clip that starts with the arm already down has its low on frame 0, with no frame before it to compare:
  // clips cut 0.15 s before the release lost the delivery's rise and gave the release 31 ms out and the wrong arm on
  // 2 of 19; with frame 0 allowed, 4.6 ms and none)
  for (let tl = Math.max(0, lo - riseWin); tl < Math.min(T - 1, hi); tl++) {
    if (lift[tl] > -0.15 || (tl > 0 && lift[tl] > lift[tl - 1]) || lift[tl] > lift[tl + 1]) continue;
    let th = tl;
    for (let t = tl + 1; t < Math.min(T, tl + riseWin + 1); t++) if (lift[t] > lift[th]) th = t;
    if (lift[th] < 0.3) continue;
    th = plateauEnd(lift, th, fps);
    if (tl < lo && th < lo) continue;
    const after = lift.slice(th, Math.min(T, th + Math.max(2, Math.trunc(0.15 * fps))));
    out.push([tl, th, lift[th] - lift[tl], after.length ? lift[th] - aminN(after) : 0]);
  }
  return out;
}

/** The frame an upswing tops out, given the frame of the highest reading.
 * Seen from behind or in front the wrist stays at full height for several frames as the arm comes through the
 * vertical, and which of those reads a hair higher is noise: the middle of the run (within 3% of an arm length
 * of the highest) is when the arm is upright.
 * And a wrist misread around the top (it reads high, drops half an arm length the next frame, and is back up
 * within 0.1 s) did not go down and up again in that time: the top is then where it is last up.
 * Back up means above the shoulder again. Without that, a clean release whose wrist fell from 1.17 arm lengths above
 * the shoulder to 1.10 below it, and read 0.51 below on the next frame, had its top put there, on a wrist by the
 * hips: the bowling arm lost its swing, and a slightly darker copy of a phone clip came out as the other arm, nine
 * frames late. */
function plateauEnd(lift: Arr1, th: number, fps: number): number {
  const top = lift[th], end = Math.min(lift.length - 1, th + Math.max(2, Math.round(0.1 * fps)));
  let a = th, b = th;
  while (a > 0 && lift[a - 1] >= top - 0.03) a--;
  while (b < lift.length - 1 && lift[b + 1] >= top - 0.03) b++;
  let t = Math.round((a + b) / 2), low = Infinity, back = -Infinity;
  for (let u = b + 1; u <= end; u++) {
    low = Math.min(low, lift[u]);
    if (low < top - 0.5 && lift[u] >= low + 0.5 && (!ARM_RULES.backUp || lift[u] > 0) && lift[u] >= back - 0.1) { t = u; back = Math.max(back, lift[u]); }
  }
  return t;
}

/** A wrist up (or down) for one frame only: the frames either side of it agree with each other (within `agree` arm
 * lengths of height) and it is `jump` arm lengths or more away from both. No arm does that, at any frame rate: at a
 * bowling arm's release the wrist is above the shoulder for two frames or more even at 25 frames a second (67 of 67
 * real clips). On heavily compressed video the model does misread a wrist this way, and one such frame scored as a
 * complete up-and-over, moving the release 6 and 8 frames late on two clips and giving the wrong arm on a third.
 * The wrist and its elbow are put back between their neighbours. Returns the joints and the frames mended. */
export const SPIKE = { on: true, jump: 1.0, agree: 0.8, alone: true };
export function mendWristSpikes(kp: Arr3, fps: number): [Arr3, number[]] {
  const at: number[] = [];
  if (!SPIKE.on || kp.length < 3) return [kp, at];
  const out = kp.map((f) => f.map((p) => p.slice()));
  for (const [sh, el, wr] of [[6, 8, 10], [5, 7, 9]]) {
    const lift = wristLift(kp, sh, el, wr, fps);
    const spike = (t: number): boolean => {
      if (t < 1 || t >= kp.length - 1) return false;
      const d1 = lift[t] - lift[t - 1], d2 = lift[t] - lift[t + 1];
      return d1 * d2 > 0 && Math.min(Math.abs(d1), Math.abs(d2)) >= SPIKE.jump && Math.abs(lift[t - 1] - lift[t + 1]) <= SPIKE.agree;
    };
    for (let t = 1; t < kp.length - 1; t++) {
      if (!spike(t)) continue;
      // Three or more spikes on successive frames, a wrist that is up, down, up, down: putting each between its
      // neighbours only turns the pattern over (a front arm held straight up for five frames at 25 a second, read up
      // at two of them, came out up at one), and which readings are the true ones it does not say: left as read.
      // (Two together are still both mended. Mending only the less sure of the two was tried: on a club clip it put
      // the bowling arm right at one more frame and moved the release three frames early.)
      let a = t, b = t; while (spike(a - 1)) a--; while (spike(b + 1)) b++;
      if (SPIKE.alone && b - a >= 2) continue;
      {
        for (const j of [el, wr]) out[t][j] = [(kp[t - 1][j][0] + kp[t + 1][j][0]) / 2, (kp[t - 1][j][1] + kp[t + 1][j][1]) / 2];
        at.push(t);
      }
    }
  }
  return [at.length ? out : kp, at];
}

/** How far a wrist's keypoint can be believed around frame t: 1 from a confidence of 0.5 up, 0.3 at 0.3 or less. */
const wristTrust = (kc: Arr2, wr: number, t: number): number =>
  npClip((meanN(kc.slice(Math.max(0, t - 1), t + 2).map((r) => r[wr])) - 0.2) / 0.3, 0.3, 1);

/** How upright the trunk is: 1 standing, 0 bent to the horizontal (shoulders level with the hips in the picture). */
export function upright(p: Arr2): number {
  const sx = (p[5][0] + p[6][0]) / 2, sy = (p[5][1] + p[6][1]) / 2, hx = (p[11][0] + p[12][0]) / 2, hy = (p[11][1] + p[12][1]) / 2;
  return (hy - sy) / Math.max(norm2(sx - hx, sy - hy), 1);
}

/** An arm's strongest up-and-over between two frames: [strength, frame of the top]. Strength is the rise plus the
 * fall after it (arm lengths, capped), marked down where the wrist was barely seen; 0 and -1 when there is none.
 * Bent double with an arm in the air is the follow-through, so those are left out. */
export function bestUpswing(kp: Arr3, kc: Arr2, sh: number, el: number, wr: number, lo: number, hi: number, fps: number): [number, number] {
  const lift = wristLift(kp, sh, el, wr, fps);
  let v = 0, at = -1;
  for (const [, th, amp, fall] of upswings(lift, lo, hi, fps)) {
    if (upright(kp[th]) < 0.5) continue;
    // One hand read twice: with an arm hidden behind the body the model can put its wrist on the other arm's for a
    // frame or two, which reads as this arm shooting up. A top where the two wrists sit on each other counts for half.
    const p = kp[th], other = wr === 10 ? 9 : 10;
    const armLen = norm2(p[el][0] - p[sh][0], p[el][1] - p[sh][1]) + norm2(p[wr][0] - p[el][0], p[wr][1] - p[el][1]);
    const twice = norm2(p[wr][0] - p[other][0], p[wr][1] - p[other][1]) < 0.2 * Math.max(armLen, 1) ? 0.5 : 1;
    const c = twice * wristTrust(kc, wr, th) * (Math.min(amp, 2.5) + Math.min(fall, 2.0));
    if (c > v) { v = c; at = th; }
  }
  return [v, at];
}

/** The arm rules added 2026-12-23 (docs/ACCURACY.md), each switchable so the accuracy loop can measure it alone. */
export const ARM_RULES = { again: true, againVote: 3, between: true, later: true, spin: true, level: true, firstClear: 1.0, oneScale: true, highPoint: true, floor: true, backUp: true, againUpright: 0.6, mirrorSure: true };

/** tuned: adds the `over_top` vote (the app uses it; the Python reference engine does not have it). */
export function decideBowlingArm(kp: Arr3, kc: Arr2, P: Arr3, fps: number, sweepHint: string | null | undefined,
  window: [number, number], tuned = false): [Arm, number, Record<string, number>, boolean, [number, number] | null] {
  let lo = Math.max(0, window[0]), hi = Math.min(kp.length, window[1]);
  if (hi - lo < 3) {   // degenerate window (very low fps / sweep at the clip edge)
    lo = Math.max(0, Math.min(lo, kp.length - 3));
    hi = Math.min(kp.length, lo + 3);
  }
  const votes: Record<string, number> = {};
  let overTop: number | null = null;
  // One arm plainly went up and over and the other plainly did not: that settles it. (The speed cues were tuned on a
  // smaller pose model whose misread wrists made the bowling arm look faster than it is; read accurately, the front
  // arm of a bowler seen from behind is often as fast, and those cues then outvoted this one.)
  let clearTop = false;
  let between: [number, number] | null = null;
  if (tuned) {
    // The bowling arm is the one that goes up and over: its wrist rises from below the shoulder to well above it
    // and falls away again, all within a third of a second. The front arm goes up and stays, or comes down
    // slowly; seen from in front or behind it can still sweep a wider arc than the bowling arm, which fooled the
    // other cues on real clips. A wrist the model could barely see counts for less.
    const best = (sh: number, el: number, wr: number) => bestUpswing(kp, kc, sh, el, wr, lo - Math.trunc(0.2 * fps), hi + Math.trunc(0.15 * fps), fps);
    let [vr, tr] = best(6, 8, 10), [vl, tl] = best(5, 7, 9);
    // An arm that is up and over again 0.35 to 0.8 s after its best top did not bowl: a bowling arm goes over once and
    // is down by the bowler's knees after it. The front arm does this (it reaches up before the release and is flung
    // up behind after it) when the bowling arm itself was never read: a blurred far arm, filmed from the side, had
    // its wrist drawn at the hips throughout, and the front arm's reach was taken for the delivery at full
    // confidence. Its up-and-over then counts for nothing, and the arm is left to the other cues at low confidence.
    if (ARM_RULES.again) {
      const again = (sh: number, el: number, wr: number, t: number): number => (t < 0 ? -1 : upswings(wristLift(kp, sh, el, wr, fps), 0, kp.length, fps)
        .find(([, th, amp]) => th - t >= 0.35 * fps && th - t <= 0.8 * fps && amp >= 1.0 && upright(kp[th]) >= ARM_RULES.againUpright)?.[1] ?? -1);
      const ar = again(6, 8, 10, tr), al = again(5, 7, 9, tl);
      // (and it counts against that arm, as much as three of the other cues: with the bowling arm unread, every one
      // of them follows the arm that moves. The release is then somewhere between this arm's two tops.)
      if ((ar >= 0) !== (al >= 0) && ARM_RULES.againVote) { votes.came_back = ar >= 0 ? -1 : 1; between = ar >= 0 ? [tr, ar] : [tl, al]; }
      if (ar >= 0) vr = 0;
      if (al >= 0) vl = 0;
    }
    overTop = Math.abs(vr - vl) > 0.5 ? npSign(vr - vl) : 0;
    // After the ball has gone, the other arm swings up behind the bowler, about 0.3 s after the release and often
    // as high and as fast (ten of the real test clips show it; one shows the front arm going over before the
    // release instead). So when both arms go over the top, one 0.15 to 0.45 s after the other, the first is the
    // bowling arm, and the other cues are read up to just after it, so the trailing arm's swing isn't in them.
    // (The first must be a full one, 2.7 or more: a front arm reaching up before the release is weaker than that.
    // And not when the later one is the stronger by 1.0 or more: a waist-up close-up from behind had the front arm's
    // bump before the release pass for a full swing, at 2.84 against the bowling arm's 4.33.)
    const [v1, v2] = tr < tl ? [vr, vl] : [vl, vr], first = tr < tl ? 1 : -1;
    if (v1 >= 2.7 && Math.min(vr, vl) >= 2.0 && Math.abs(tr - tl) >= 0.15 * fps && Math.abs(tr - tl) <= 0.45 * fps && !(ARM_RULES.later && v2 - v1 >= 1.0)) {
      const topSpeed = (sh: number, wrj: number, t: number) => { const sp = armSpeed2d(kp, sh, wrj, fps), d = Math.round(0.05 * fps) + 1; return amaxN(sp.slice(Math.max(0, t - d), t + d)); };
      const w1 = tr < tl ? topSpeed(6, 10, tr) : topSpeed(5, 9, tl), w2 = tr < tl ? topSpeed(5, 9, tl) : topSpeed(6, 10, tr);
      // (unless the first went over the top at well under half the speed of the second: that is the front arm
      // reaching up before a spinner's release, not a bowling arm, which is at its fastest there. The second must
      // then be about as strong a swing as the first: at 100 frames a second from in front, one jittery frame on
      // the trailing wrist read as ten times the bowling arm's speed, with the bowling arm's swing far the stronger.)
      if (w1 < 0.4 * w2 && (!ARM_RULES.spin || v2 >= v1 - 0.5)) overTop = -first;
      // (two swings as strong as each other, the second the faster by a tenth or more: the up-and-over cannot say
      // which bowled. A left-arm spinner's front arm went up first at 3.56 against the bowling arm's 3.54.)
      else if (ARM_RULES.level && v1 - v2 < 0.5 && w2 >= 1.1 * w1) overTop = 0;
      else {
        overTop = first;
        hi = Math.max(lo + 3, Math.min(hi, Math.min(tr, tl) + Math.trunc(0.1 * fps) + 1));
        // (and a first swing plainly the stronger settles it as it does for one arm alone: the speed cues, read in
        // the short stretch left, were following a hidden front wrist that jumped about, and outvoted it)
        if (v1 - v2 >= ARM_RULES.firstClear) clearTop = true;
      }
    } else if (Math.max(vr, vl) >= 2.7 && Math.abs(vr - vl) >= 1.5) clearTop = true;
  }
  const wr = armSpeed2d(kp, 6, 10, fps).slice(lo, hi), wl = armSpeed2d(kp, 5, 9, fps).slice(lo, hi);
  votes.speed_2d = npSign(npPercentile(wr, 90) - npPercentile(wl, 90));
  const lr = wristLift(kp, 6, 8, 10, tuned ? fps : 30).slice(lo, hi), ll = wristLift(kp, 5, 7, 9, tuned ? fps : 30).slice(lo, hi);
  // height reached while moving fast (the front arm is high early and slow; the bowling arm high & fast)
  // (tuned: both arms against the faster arm's top speed. Each against its own made a slow front arm that is high
  // count as "fast and high": this vote was wrong on 16 of 70 clips with the arm known, and is on 9 so.)
  let mr = amaxN(wr) + 1e-6, ml = amaxN(wl) + 1e-6;
  if (tuned && ARM_RULES.oneScale) mr = ml = Math.max(mr, ml);
  const fr = lr.map((v, i) => v * (wr[i] / mr)), fl = ll.map((v, i) => v * (wl[i] / ml));
  votes.fast_high_2d = npSign(amaxN(fr) - amaxN(fl));
  const w3r = armAngularSpeed(P, R_SH, R_WR, fps).slice(lo, hi), w3l = armAngularSpeed(P, L_SH, L_WR, fps).slice(lo, hi);
  votes.speed_3d = npSign(npPercentile(w3r, 90) - npPercentile(w3l, 90));
  if (sweepHint === "left" || sweepHint === "right") votes.sweep_2d = sweepHint === "right" ? 1.0 : -1.0;
  if (overTop !== null) votes.over_top = overTop;
  // With no up-and-over to go by (the clip starts with the arm already rising, or neither arm's swing is clearer
  // than the other's), the arm whose wrist gets plainly higher above its shoulder around the delivery is the one.
  if (overTop === 0 && ARM_RULES.highPoint) {
    const hr = amaxN(lr), hl = amaxN(ll);
    if (Math.max(hr, hl) >= 0.8 && Math.abs(hr - hl) >= 0.4) votes.high_point = npSign(hr - hl);
  }
  const weights: Record<string, number> = { speed_2d: 1.0, fast_high_2d: 1.4, speed_3d: 0.6, sweep_2d: 1.0, over_top: clearTop ? 4.5 : 1.6, high_point: 1.6, came_back: ARM_RULES.againVote };
  let s = 0, total = 0;
  for (const [k, v] of Object.entries(votes)) { s += weights[k] * v; total += weights[k]; }
  let conf = Math.abs(s) / total;
  // (settled by a plain up-and-over: two near-tied speed cues on the other side do not make it a coin toss)
  if (ARM_RULES.floor && clearTop && npSign(s) === overTop) conf = Math.max(conf, 0.75);
  return [s >= 0 ? "right" : "left", conf, votes, clearTop, votes.came_back === (s >= 0 ? 1 : -1) ? between : null];
}

/** The user says which arm bowled: were left and right read the wrong way round? `own`: what the app decides by itself
 * (decideBowlingArm). So when every cue says the other arm bowled: the detector labelled the body as if it faced the
 * other way. Or when the other arm plainly goes up and over and this one plainly does not, whatever the speed cues say.
 * But only against a decision that was itself sure (`mirrorSure`). When the app's own answer is the arm the user gave,
 * mirroring breaks a clip read right: "yes, right-arm" moved a release seven frames early. When it was a guess, the
 * labels are as good as they were: "no, right-arm" to a left called at 0.06 only gave the same wrong arm the other name. */
export function mirrorForUser(arm: Arm, own: ReturnType<typeof decideBowlingArm>): boolean {
  const [autoArm, conf, v, clearTop] = own, other = arm === "right" ? -1 : 1;
  if (ARM_RULES.mirrorSure && (autoArm === arm || !(clearTop || conf >= 0.5))) return false;
  return (v.fast_high_2d === other && (v.speed_2d === other || v.over_top === other)) || (clearTop && v.over_top === other);
}

/** Is the arm decided at confidence `conf` still a question for the user? Seen from behind or in front, where the cues
 * are weakest, an even split counts too. (The page asks by the same rule: lib/shown.ts.) */
export function armInDoubt(conf: number, view: string): boolean {
  return conf < 0.5 || (view !== "side_on" && round(conf, 2) <= 0.5);
}

/** Where the release is put when the frame found for it (`br`) is outside the other arm's two tops (`between`, from
 * decideBowlingArm): 0.43 of the way from the first to the second. Null when there is nothing to correct. */
export function releaseBetween(between: [number, number] | null, br: number, T: number): number | null {
  if (!between || !ARM_RULES.between || (br >= between[0] && br <= between[1])) return null;
  return Math.trunc(npClip(Math.round(between[0] + 0.43 * (between[1] - between[0])), 0, T - 1));
}

const gauss = (dtMs: number, mu: number, sd: number): number => -0.5 * ((dtMs - mu) / sd) ** 2;

/** Frames where a foot stops: speed falls well below its recent swing speed and stays low.
 * Relative criterion (post/pre speed) tolerates residual camera-zoom drift at broadcast frame rates; at >= 120 fps a
 * genuine stop is observable, so the absolute criterion tightens. Windows are in seconds so the detector behaves the
 * same at 25-240 fps. Returns [frame, strength]. */
export function contactOnsets(speed: Arr1, lo: number, hi: number, thr: number, minStill: number,
  fps = 30.0): [number, number][] {
  const out: [number, number][] = [];
  const preN = Math.max(4, Math.trunc(round(0.12 * fps)));
  const hiFps = npClip((fps - 60.0) / 60.0, 0.0, 1.0);   // 0 at <=60 fps, 1 at >=120 fps
  const relNow = 0.6 - 0.3 * hiFps;                     // speed now vs swing speed
  const relPost = 0.45 - 0.2 * hiFps;
  const absPost = 2.5 - 1.5 * hiFps;                    // x thr (body heights / s)
  lo = Math.max(1, lo);
  hi = Math.min(speed.length - minStill, hi);
  for (let t = lo; t < hi; t++) {
    const pre = amaxN(speed.slice(Math.max(0, t - preN), t));
    const post = npMedian(speed.slice(t, t + minStill + 1));
    if (pre < 1.6 * thr) continue;   // foot was not swinging
    if (speed[t] > relNow * pre || post > relPost * pre || speed[t] > speed[t - 1]) continue;
    if (post > absPost * thr) continue;   // still moving in absolute terms
    out.push([t, Math.min(pre / Math.max(post, 0.2 * thr), 6.0)]);
  }
  // keep the first frame of each run of consecutive onsets
  const dedup: [number, number][] = [];
  const gap = Math.max(1, Math.trunc(round(0.01 * fps)));
  for (const [t, st] of out) {
    const last = dedup[dedup.length - 1];
    if (last && t - last[0] <= gap) {
      if (st > last[1]) dedup[dedup.length - 1] = [last[0], st];
      continue;
    }
    dedup.push([t, st]);
  }
  return dedup;
}

/** The event rules added 2026-12-23 (docs/ACCURACY.md), each switchable so the accuracy loop can measure it alone. */
export const EVENT_RULES = { swing: true, fastTop: true, ankleSeen: true, ftFrom: 0.2, sameStop: true, wristsApart: 0.3, ftSeen: true };

/** fixed: events the user placed (window-relative frames). The remaining events are detected around them, so e.g.
 * moving back-foot contact re-searches front-foot contact after it instead of keeping a stale one.
 * firstStop: a front-foot landing may go back to the first frame of its stop (not on a clip filmed from behind). */
export function detectEvents(kp: Arr3, kc: Arr2, kpStab: Arr3, P: Arr3, side: Side, up: number[], forward: number[],
  fps: number, bodyPx: Arr1, sweepWindow: [number, number], sweepPeak: number | null = null,
  fixedIn?: Partial<Record<EventKey, number | null>> | null, tuned = false, firstStop = false): Events {
  const T = kp.length;
  const ms = 1000.0 / fps;
  const conf: Partial<Record<EventKey, number>> = {};
  const meth: Partial<Record<EventKey, string>> = {};
  const fixed: Partial<Record<EventKey, number>> = {};
  for (const [k, v] of Object.entries(fixedIn ?? {})) {
    if (v !== null && v !== undefined) fixed[k as EventKey] = Math.trunc(npClip(v, 0, T - 1));
  }
  const kcAt = (a: number, b: number, j: number) => kc.slice(Math.max(0, a), b).map((r) => r[j]);

  // ---------------- ball release: final upswing of the bowling wrist ----------------
  const lift = wristLift(kp, side.c_sh, side.c_el, side.c_wr, tuned ? fps : 30);   // (uniform_filter1d size=1 is the identity)
  const w2 = armSpeed2d(kp, side.c_sh, side.c_wr, fps);
  let [lo, hi] = sweepWindow;
  const anchor = Math.trunc(npClip(sweepPeak === null ? Math.floor((lo + hi) / 2) : sweepPeak, 0, T - 1));
  lo = Math.max(0, lo - Math.trunc(0.2 * fps));
  hi = Math.min(T - 1, hi + Math.trunc(0.15 * fps));
  // Candidate releases: a rise of the wrist from below the shoulder (arm down/back) to a peak above it, followed by
  // the fall into the follow-through. (A gather where the arms drop from overhead is a fall without a preceding
  // rise, so it never qualifies.)
  const riseWin = Math.max(3, Math.trunc(0.3 * fps));
  let bestC: [number, number, number] | null = null;   // (score, t_low, t_high); Python max() on tuples
  const cands: [number, number, number][] = [];
  const full = new Set<string>();   // candidates with a complete rise above the shoulder and fall into the follow-through
  for (let tl = lo; tl < hi; tl++) {
    if (lift[tl] > -0.15 || lift[tl] > lift[Math.max(0, tl - 1)] || lift[tl] > lift[Math.min(T - 1, tl + 1)]) continue;
    const segHi = Math.min(T, tl + riseWin + 1);
    let th = tl;
    for (let t = tl + 1; t < segHi; t++) if (lift[t] > lift[th]) th = t;
    if (lift[th] < 0.3) continue;
    if (tuned) th = plateauEnd(lift, th, fps);
    const amp = lift[th] - lift[tl];
    const riseS = Math.max(1, th - tl) / fps;
    const after = lift.slice(th, Math.min(T, th + Math.max(2, Math.trunc(0.15 * fps))));
    const fall = after.length ? lift[th] - aminN(after) : 0.0;
    const prox = Math.abs(th - anchor) / fps;
    let score = amp + 0.6 * Math.min(fall, 2.0) + 0.15 * Math.min(amp / riseS, 20) - 3.0 * prox;
    if (tuned) {
      // Bent double with an arm in the air is the follow-through, not the release (the trailing arm swings up
      // behind the bowler a quarter of a second after the ball has gone). And a peak on a wrist the model could
      // barely see (hidden behind the umpire, say) is worth less than one it saw clearly.
      if (upright(kp[th]) < 0.5) continue;
      score = wristTrust(kc, side.c_wr, th) * (score + 3.0 * prox) - 3.0 * prox;
    }
    cands.push([score, tl, th]);
    if (amp >= 1.5 && fall >= (tuned ? 1.3 : 1.5)) full.add(`${tl},${th}`);
    if (!bestC || score > bestC[0] || (score === bestC[0] && (tl > bestC[1] || (tl === bestC[1] && th > bestC[2])))) {
      bestC = [score, tl, th];
    }
  }
  let tLow: number, tTop: number;
  if (fixed.br !== undefined) {
    tTop = fixed.br;
    tLow = Math.max(0, tTop - riseWin);
  } else if (bestC) {
    [, tLow, tTop] = bestC;
    // The release is the last complete up-and-over: when a later candidate also rises well above the shoulder and
    // falls away into the follow-through, the earlier one was the gather or the back-swing (seen from behind, the
    // 2D speed peak that anchors the search can sit on the back-swing).
    if (full.has(`${tLow},${tTop}`)) {
      let pick: [number, number, number] | null = null;   // Python max(key=(t_high, score, t_low))
      for (const c of cands) {
        if (!full.has(`${c[1]},${c[2]}`) || c[2] - tTop < 0.1 * fps) continue;
        if (!pick || c[2] > pick[2] || (c[2] === pick[2] && (c[0] > pick[0] || (c[0] === pick[0] && c[1] > pick[1])))) pick = c;
      }
      if (pick) [, tLow, tTop] = pick;
    }
  } else {
    let tFast = lo;
    if (hi > lo) for (let t = lo + 1; t < hi; t++) if (w2[t] > w2[tFast]) tFast = t;
    tLow = tFast;
    tTop = argmaxBy(Math.max(0, tFast - 2), Math.min(T, tFast + 3), (t) => lift[t]);
  }
  let br = tTop;
  // high frame rate: release sits just past vertical, where the arm is fastest. (Only where the arm is seen to be
  // fast at the top, at half its fastest during the rise or more: from behind the arm's turn in the picture is
  // slowest at the top and quickening, so the fastest frame was always the last one looked at, a frame or two late.)
  if (fps >= 90 && fixed.br === undefined && (!tuned || !EVENT_RULES.fastTop || w2[tTop] >= 0.5 * amaxN(w2.slice(Math.min(tLow, tTop), tTop + 1)))) {
    const span = Math.max(1, Math.trunc(round(0.012 * fps)));
    br = argmaxBy(tTop, Math.min(T, tTop + span + 1), (t) => w2[t]);
  }
  meth.br = "wrist_final_upswing_peak";
  conf.br = npClip(0.35 + 0.5 * meanN(kcAt(br - 1, br + 2, side.c_wr))
    + (lift[tLow] < 0 && 0 < lift[tTop] ? 0.15 : -0.15), 0.15, 0.95);
  // How much of a swing it was: a release is a rise of 1.5 arm lengths or more and a fall of 1.4 within a quarter of
  // a second (every real release read by eye has both). A man lifting a sweater over his head scored 0.95 as a
  // release without this; less of a swing is less of a release, down to 0.3 of the confidence. Not judged where the
  // clip ends inside that quarter second, or the user placed the release.
  let swing: number | null = null;
  const fallN = Math.max(2, Math.round(0.25 * fps));
  if (tuned && fixed.br === undefined && tTop + fallN < T) {
    // (the rise from the wrist's lowest in the 0.45 s before the top, not from the candidate's own low frame: a release
    // found without a candidate, or whose rise began before the window, has no low frame worth the name)
    const rise = lift[tTop] - aminN(lift.slice(Math.max(0, tTop - Math.round(0.45 * fps)), tTop + 1));
    swing = npClip(Math.min(rise / 1.5, (lift[tTop] - aminN(lift.slice(tTop, tTop + fallN + 1))) / 1.4), 0.3, 1);
    if (EVENT_RULES.swing) conf.br = Math.max(0.15, conf.br * swing);
  }

  // At a release the bowling hand is over the head and the other has come down: on 33 real releases read by eye the
  // wrists were half a body height or more apart. Two wrists read on nearly the same spot are one arm read twice: the
  // frame is not a release that was seen, nor is the arm it was found on known to be the one that bowled.
  const oneArm = tuned && fixed.br === undefined && norm2(kp[br][side.c_wr][0] - kp[br][side.c_fwr][0], kp[br][side.c_wr][1] - kp[br][side.c_fwr][1])
    < EVENT_RULES.wristsApart * Math.max(bodyPx[br], 1);
  const swingConf = conf.br;   // (how clear the arm swing itself was)
  if (oneArm) conf.br = Math.min(conf.br, 0.3);

  // ---------------- upper-arm horizontal: elbow rises through shoulder height ----------------
  const elRel = kp.map((f) => f[side.c_sh][1] - f[side.c_el][1]);   // >0 when elbow above shoulder
  let uah: number | null = fixed.uah ?? null;
  if (uah === null) {
    for (let t = br; t > Math.max(tLow, br - Math.trunc(0.3 * fps)); t--) {
      if (elRel[t] >= 0 && 0 > elRel[t - 1]) {
        uah = Math.abs(elRel[t]) <= Math.abs(elRel[t - 1]) ? t : t - 1;
        break;
      }
    }
  }
  if (fixed.uah !== undefined) {
    meth.uah = "user"; conf.uah = 1.0;
  } else if (uah === null) {
    // fall back to 3D elevation
    const elev = P.map((f) => {
      const ua = unitK([f[side.elbow][0] - f[side.shoulder][0], f[side.elbow][1] - f[side.shoulder][1],
        f[side.elbow][2] - f[side.shoulder][2]]);
      return degrees(Math.asin(npClip(ua[0] * up[0] + ua[1] * up[1] + ua[2] * up[2], -1, 1)));
    });
    for (let t = br; t > Math.max(1, br - Math.trunc(0.3 * fps)); t--) {
      if (elev[t] >= 0 && 0 > elev[t - 1]) { uah = t; break; }
    }
    meth.uah = "elevation_3d";
    conf.uah = uah !== null ? 0.4 : 0.0;
  } else {
    meth.uah = "elbow_crosses_shoulder_2d";
    conf.uah = 0.7;
  }
  if (uah !== null && fixed.uah === undefined && uah >= br) {
    uah = br >= 1 ? br - 1 : null;   // the crossing can share release's frame at low fps; UAH precedes it
  }

  // ---------------- foot contacts: ankle stationarity in stabilised image coordinates ----------------
  const h = bodyPx.map((v) => Math.max(v, 1.0));
  const footSpeed = (j: number): Arr1 => {
    const g = gradient2(kpStab.map((f) => f[j]));
    const sp = g.map((d, t) => (norm2(d[0], d[1]) * fps) / h[t]);   // body heights per second
    return uniformFilter1dScipy(sp, Math.max(3, Math.trunc(round(0.025 * fps))));
  };
  const spF = footSpeed(side.c_fan), spB = footSpeed(side.c_ban);
  const thr = 0.55;   // body heights / s (~1 m/s for a 1.8 m athlete); swing foot moves 3-8 h/s
  const still = Math.max(2, Math.trunc(round(0.04 * fps)));
  let fLo = br - Math.trunc(0.35 * fps);
  const fHi = br - Math.max(1, Math.trunc(0.015 * fps)) + 1;
  if (fixed.bfc !== undefined) fLo = fixed.bfc + Math.max(1, Math.trunc(round(0.08 * fps)));   // front foot lands after the back foot
  // (a foot that stops counts only where its ankle was seen: with the feet below the picture the ankles are guessed,
  // and a guess that stops moving is not a contact. Mean confidence over the frames of the stop, since a single
  // low frame at a true contact is common.)
  const seen = (c: [number, number][], j: number) => (tuned && EVENT_RULES.ankleSeen ? c.filter(([t]) => meanN(kcAt(t - 1, t + still + 1, j)) >= 0.3) : c);
  let ffcC = seen(contactOnsets(spF, fLo, fHi, thr, still, fps), side.c_fan);
  const onsF = ffcC;
  // Zeni secondary cue: front ankle most anterior relative to pelvis (3D) - adds candidates for side views
  const fu = dot(forward, up);
  const fwd = unitK(forward.map((v, i) => v - up[i] * fu));
  const frontRel = P.map((f) => (f[side.front_ankle][0] - f[PELVIS][0]) * fwd[0]
    + (f[side.front_ankle][1] - f[PELVIS][1]) * fwd[1] + (f[side.front_ankle][2] - f[PELVIS][2]) * fwd[2]);
  let priorF = Math.max(0, br - Math.trunc(round(FFC_BR_MS[0] / ms)));
  if (fixed.bfc !== undefined) {
    const loP = Math.min(T - 1, fixed.bfc + 1);
    priorF = Math.trunc(npClip(fixed.bfc + round(BFC_FFC_MS[0] / ms), loP, Math.min(T - 1, Math.max(loP, br - 1))));
  }
  ffcC = [...ffcC, [priorF, 0.0]];
  if (fixed.ffc !== undefined) ffcC = [[fixed.ffc, 6.0]];
  let best: [number, number, number, number, number] | null = null;
  for (const [f, sf] of ffcC) {
    const lp = 1.5 * gauss((br - f) * ms, ...FFC_BR_MS);
    const zeniF = f > 0 && frontRel[f] >= amaxN(frontRel.slice(Math.max(0, f - 2), f + 3)) - 0.03 ? 0.4 : 0.0;
    let bfcC = seen(contactOnsets(spB, f - Math.trunc(0.45 * fps), f - Math.max(1, Math.trunc(0.05 * fps)) + 1, thr, still, fps), side.c_ban);
    bfcC = [...bfcC, [Math.max(0, f - Math.trunc(round(BFC_FFC_MS[0] / ms))), 0.0]];
    if (fixed.bfc !== undefined) bfcC = [[fixed.bfc, 6.0]];
    for (const [b, sb] of bfcC) {
      const lb = 1.5 * gauss((f - b) * ms, ...BFC_FFC_MS);
      const score = lp + lb + 0.8 * Math.log1p(sf) + 0.6 * Math.log1p(sb) + zeniF;
      if (best === null || score > best[0]) best = [score, f, b, sf, sb];
    }
  }
  let [, ffc, bfcStill, sf, sb] = best!;
  // A foot that stopped and stayed still landed when it stopped. The typical time from landing to release (126 ms)
  // pulls the choice to a second reading of the same stop a frame or two later: a medium pacer takes 170 to 210 ms.
  // So a landing goes back to the first frame of its stop, when that was a clear stop up to 0.085 s earlier and the
  // foot was still from then on.
  // A leg hanging in the air before it comes down can look as still. Two things tell it from a landing: a landing foot
  // was coming down the picture into its stop (on a poor copy of a front-on clip it was not, and a right answer was
  // moved off), and the camera is not behind the bowler, who then swings that leg away from it: there the rule moved
  // the landing to a foot still off the ground on all five clips it touched.
  if (tuned && EVENT_RULES.sameStop && firstStop && fixed.ffc === undefined) {
    const back = Math.max(1, Math.round(0.07 * fps)), ankleY = (t: number) => kpStab[Math.max(0, t)][side.c_fan][1];
    const first = onsF.find(([t, st]) => t < ffc && ffc - t <= Math.round(0.085 * fps) && st >= 4 && amaxN(spF.slice(t, ffc + 1)) <= 2 * thr
      && ankleY(t) - ankleY(t - back) > 0.01 * Math.max(bodyPx[t], 1));
    if (first && bfcStill <= first[0] - Math.max(2, Math.round(0.08 * fps))) [ffc, sf] = first;
  }
  if (sf === 0.0) meth.ffc = "timing_prior";
  if (sb === 0.0) meth.bfc = "timing_prior";
  meth.ffc ??= "foot_stops_stabilised_2d";
  meth.bfc ??= "foot_stops_stabilised_2d";
  // The back foot touches down before it stops moving: it lands on the toe or the outside edge and rolls flat. The
  // cue above finds where it stops. Against the first touch labelled by eye on 16 real clips at 24 to 30 frames a
  // second (two independent labellings, agreeing to a frame), that was late on 14, by 55 ms at the median; the front
  // foot, which lands heel first and stops at once, was not late (median 0). So the back-foot contact is put that
  // much earlier. Only at these frame rates: there are no labels yet at 50 and over, where the cue's own windows
  // are shorter. (A rendered figure's foot stops the instant it lands, so this cannot be seen on rendered clips.)
  let bfc = bfcStill;
  if (meth.bfc === "foot_stops_stabilised_2d" && fixed.bfc === undefined && fps < 45 && BFC_TOUCH_LEAD_S > 0)
    bfc = Math.max(0, bfcStill - Math.max(1, Math.round(BFC_TOUCH_LEAD_S * fps)));
  conf.ffc = npClip(0.25 + 0.1 * Math.min(sf, 4) + 0.3 * meanN(kcAt(ffc - 1, ffc + 2, side.c_fan)), 0.2, 0.85);
  conf.bfc = npClip(0.2 + 0.08 * Math.min(sb, 4) + 0.3 * meanN(kcAt(bfc - 1, bfc + 2, side.c_ban)), 0.15, 0.8);
  // contacts placed from typical timing (no clear foot-strike signal) are estimates, not measurements
  if (meth.ffc === "timing_prior") conf.ffc = 0.25;
  if (meth.bfc === "timing_prior") conf.bfc = 0.2;

  // ---------------- follow-through: next back-foot contact after release ----------------
  // (looked for from 0.2 s after the release when tuned, not 0.12: the back foot dragging through just after the
  // release stalls for a frame or two there, and that was taken for the step)
  let ftC = contactOnsets(spB, br + Math.trunc((tuned ? EVENT_RULES.ftFrom : 0.12) * fps), br + Math.trunc(0.9 * fps), thr, still, fps);
  // (nor is a step, found or placed from typical timing, shown where that ankle is not in sight)
  if (tuned && EVENT_RULES.ftSeen) ftC = seen(ftC, side.c_ban);
  let ft = ftC.length ? ftC[0][0] : Math.min(T - 1, br + Math.trunc(0.5 * fps));
  if (fixed.ft !== undefined) { ft = fixed.ft; ftC = [[fixed.ft, 6.0]]; }
  meth.ft = ftC.length ? "back_foot_recovery_step" : "fixed_offset";
  conf.ft = ftC.length ? 0.6 : 0.3;
  for (const k of Object.keys(fixed) as EventKey[]) { meth[k] = "user"; conf[k] = 1.0; }
  // A moment placed from typical timing that the clip does not reach is not a placement: it used to be pinned to the
  // clip's first or last frame and shown as found (a follow-through on the last frame on 21 of 73 stored clips, a
  // back-foot landing on frame 0 with nothing before it on 5). It is now left out, as a moment that is not in the clip.
  let ffcOut: number | null = ffc, bfcOut: number | null = bfc, ftOut: number | null = ft;
  if (CLAMPED.drop) {
    if (meth.ffc === "timing_prior" && fixed.bfc === undefined && br - Math.trunc(round(FFC_BR_MS[0] / ms)) < 0) { ffcOut = null; delete conf.ffc; delete meth.ffc; }
    if (meth.bfc === "timing_prior" && (ffcOut === null || ffc - Math.trunc(round(BFC_FFC_MS[0] / ms)) < 0)) { bfcOut = null; delete conf.bfc; delete meth.bfc; }
    if (meth.ft === "fixed_offset" && (br + Math.trunc(0.5 * fps) > T - 1 || (tuned && EVENT_RULES.ftSeen && meanN(kcAt(ft - 2, ft + 3, side.c_ban)) < 0.3))) { ftOut = null; delete conf.ft; delete meth.ft; }
  }
  return { bfc: bfcOut, ffc: ffcOut, uah, br, ft: ftOut, confidence: conf, method: meth, bfcSettled: bfcOut === null ? null : fixed.bfc === undefined ? bfcStill : bfc, swing, oneArm, swingConf };
}

/** Anterior direction (horizontal) from the hip line: up x (R_hip - L_hip). */
export function facingDirection(P: Arr3, up: number[], frames: number[]): number[] {
  const acc = [0, 0, 0];
  for (const t of frames) {
    const f = cross(up, [P[t][R_HIP][0] - P[t][L_HIP][0], P[t][R_HIP][1] - P[t][L_HIP][1], P[t][R_HIP][2] - P[t][L_HIP][2]]);
    const fu = dot(f, up);
    const u = unitK(f.map((v, i) => v - up[i] * fu));
    for (let i = 0; i < 3; i++) acc[i] += u[i];
  }
  return unitK(acc.map((v) => v / frames.length));
}

/** Median horizontal image distance between the ankles from FFC to just after release, in leg lengths.
 * The planted stride is ~1.1 leg lengths long, so this is ~1 when filmed side-on and ~0-0.3 from behind or in front:
 * a depth-free view cue, measured when the stride is open. */
export function strideAcross(kp: Arr3, k: Arr1, legM: number, side: Side, ffc: number | null, br: number): number | null {
  if (ffc === null || ffc === undefined || br < ffc) return null;
  const dx: Arr1 = [];
  for (let t = ffc; t < Math.min(kp.length, br + 3); t++) {
    dx.push(Math.abs(kp[t][side.c_fan][0] - kp[t][side.c_ban][0]) / Math.max(k[t] * legM, 1e-6));
  }
  return npMedian(dx);
}

/** Side-on / behind / front-on from the direction of travel in camera axes (z = optical axis).
 * The planted stride's foreshortening (strideAcross) decides when it is clear; otherwise the apparent hip width /
 * torso length ratio during the run-up (side-on -> narrow), then the 3D direction. */
/** events.arm_peak_speed: peak angular speed (deg/s) of the bowling arm's shoulder-to-wrist line from 0.25 s before
 * release to 0.1 s after, on the refined 2D keypoints: the second-fastest frame step, so one keypoint glitch doesn't
 * count, and steps over 110 deg (a swap or a misdetection) are left out. null with fewer than two usable steps. */
export function armPeakSpeed(kp: Arr3, kc: Arr2, sh: number, wr: number, br: number, fps: number): number | null {
  const lo = Math.max(0, br - round(0.25 * fps)), hi = Math.min(kp.length - 1, br + round(0.1 * fps));
  const steps: number[] = [];
  for (let t = lo; t < hi; t++) {
    if (Math.min(kc[t][sh], kc[t][wr], kc[t + 1][sh], kc[t + 1][wr]) < 0.3) continue;
    const a0 = Math.atan2(kp[t][wr][1] - kp[t][sh][1], kp[t][wr][0] - kp[t][sh][0]);
    const a1 = Math.atan2(kp[t + 1][wr][1] - kp[t + 1][sh][1], kp[t + 1][wr][0] - kp[t + 1][sh][0]);
    const twoPi = 2 * Math.PI;
    const d = ((((a1 - a0 + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;   // Python's % (always >= 0)
    if (Math.abs(d) <= (110 * Math.PI) / 180) steps.push(Math.abs(d));
  }
  if (steps.length < 2) return null;
  steps.sort((x, y) => x - y);
  return ((steps[steps.length - 2] * 180) / Math.PI) * fps;
}

export function classifyView(forwardCam: number[], kp?: Arr3 | null, _kc?: Arr2 | null, runup?: number[] | null,
  strideX?: number | null): ViewInfo {
  const f = unitK(forwardCam);
  const ang = degrees(Math.acos(npClip(Math.abs(f[2]), 0, 1)));   // 0 = along optical axis
  let ratio: number | null = null;
  if (kp && runup && runup.length) {
    ratio = npMedian(runup.map((t) => {
      const p = kp[t];
      const hipw = norm2(p[11][0] - p[12][0], p[11][1] - p[12][1]);
      const torso = norm2((p[5][0] + p[6][0]) / 2 - (p[11][0] + p[12][0]) / 2, (p[5][1] + p[6][1]) / 2 - (p[11][1] + p[12][1]) / 2);
      return hipw / Math.max(torso, 1);
    }));
  }
  // Behind or in front: seen from behind, the bowler's right shoulder is on the right of the picture; from in front,
  // on the left. That order (in torso lengths, over the run-up, or the whole clip without one) was right on all 13
  // real behind/front clips tested, including broadcast ones where the 3D direction of travel (weak depth) was not;
  // the 3D direction still decides when the shoulders are too close to call.
  let order: number | null = null;
  if (kp && kp.length) {
    const ts = runup && runup.length ? runup : kp.map((_, i) => i);
    order = npMedian(ts.map((t) => {
      const p = kp[t];
      const torso = norm2((p[5][0] + p[6][0]) / 2 - (p[11][0] + p[12][0]) / 2, (p[5][1] + p[6][1]) / 2 - (p[11][1] + p[12][1]) / 2);
      return (p[6][0] - p[5][0]) / Math.max(torso, 1);
    }));
  }
  const sure = order !== null && Math.abs(order) > 0.2;
  const behind = sure ? order! > 0 : f[2] >= 0, behindStrict = sure ? order! > 0 : f[2] > 0;
  let view: ViewInfo["view"];
  if (strideX != null && (strideX > 0.7 || strideX < 0.4)) {
    // behind/front-on clips measure 0.03-0.3, side-on 1.0-1.1 (an oblique ~35-45 deg view lands in between)
    view = strideX > 0.7 ? "side_on" : behind ? "behind" : "front_on";
  } else if (ratio !== null) {
    // the 2D ratio is the more reliable cue (depth from monocular lifting is weak)
    if (ratio < 0.28) view = "side_on";
    else if (ratio > 0.42) view = behind ? "behind" : "front_on";
    else view = ang > 55 ? "side_on" : behind ? "behind" : "front_on";
  } else {
    view = ang > 55 ? "side_on" : behindStrict ? "behind" : "front_on";
  }
  const out: ViewInfo = { view, angle_to_optical_axis_deg: round(ang, 1),
    hip_width_ratio: ratio === null ? null : round(ratio, 3) };
  if (strideX != null) out.stride_across = round(strideX, 2);
  // An oblique camera (well off the line of the pitch, or high in the stands) shows up as the two 2D cues
  // contradicting each other, or both sitting in their in-between bands so only the weak 3D direction decided.
  // Plane-specific measurements aren't trustworthy then.
  const sDec = strideX != null && (strideX > 0.7 || strideX < 0.4);
  const rDec = ratio !== null && (ratio < 0.28 || ratio > 0.42);
  const clash = sDec && rDec && ((strideX! > 0.7) !== (ratio! < 0.28));
  // With no run-up in the clip the stride is the only 2D cue. When it says the camera looks along the pitch but the
  // body's 3D direction of travel runs well across the picture, the camera is behind (or in front) and off to one
  // side: short clips cut from edited footage show this (real IPL net clips, 2026-10-27).
  const lone = sDec && ratio === null && strideX! < 0.4 && ang > 60;
  // neither 2D cue decided (in-between values, or none at all): only the weak 3D direction chose the view
  if (clash || lone || (!sDec && !rDec)) out.oblique = true;
  return out;
}

/**
 * How fast the bowler's size in the picture changes over the second of run-up before the delivery, in % per second
 * (legs plus trunk, as the picture shows them). Null with too little run-up, or joints that were not read.
 */
export function sizeTrend(kp: Arr3, kc: Arr2, sweepHi: number, fps: number): number | null {
  const hi = Math.max(0, Math.min(kp.length - 1, sweepHi) - Math.trunc(0.3 * fps)), lo = Math.max(0, hi - Math.trunc(fps));
  const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const ts: number[] = [], vs: number[] = [];
  for (let t = lo; t < hi; t++) {
    if (Math.min(kc[t][5], kc[t][6], kc[t][11], kc[t][12], kc[t][13], kc[t][14], kc[t][15], kc[t][16]) <= 0.3) continue;
    const p = kp[t], leg = Math.max(d(p[11], p[13]) + d(p[13], p[15]), d(p[12], p[14]) + d(p[14], p[16]));
    const trunk = d([(p[5][0] + p[6][0]) / 2, (p[5][1] + p[6][1]) / 2], [(p[11][0] + p[12][0]) / 2, (p[11][1] + p[12][1]) / 2]);
    ts.push(t / fps); vs.push(Math.log(Math.max(1, leg + trunk)));
  }
  const n = ts.length;
  if (n < Math.max(6, 0.3 * fps)) return null;
  const mt = ts.reduce((a, b) => a + b, 0) / n, mv = vs.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (ts[i] - mt) * (vs[i] - mv); den += (ts[i] - mt) ** 2; }
  return den > 0 ? (num / den) * 100 : null;
}

