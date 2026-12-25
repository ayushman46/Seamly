/**
 * Identify the bowler among all tracked people and find the delivery window (port of backend/bowlnet/bowler.py).
 *
 * A delivery has an unmistakable kinematic signature: one arm sweeps ~270-360 degrees around the shoulder,
 * monotonically, in roughly half a second, peaking well above 600 deg/s, while the wrist passes above the head.
 * Umpires, batters and celebrating fielders never produce that pattern, so every track is scored by its best
 * "arm sweep" window rather than by size or track length.
 */
import { findPick, type DeliveryPick } from "./common";
import type { Arm } from "./types";
import { round } from "./util";
import { degrees, pyMod, radians } from "./events";
import { npMedian } from "./pose2d";

/** One person in one frame (backend/bowlnet/detect.py Detection). */
export interface Detection {
  frame: number;
  track: number;
  box: number[];    // (4,) x1, y1, x2, y2 in source pixels
  conf: number;
  kps: number[][];  // (17, 2) source pixels
  kcs: number[];    // (17,) confidence
}

const L_SH = 5, R_SH = 6, L_WR = 9, R_WR = 10, L_HIP = 11, R_HIP = 12;
const NOSE = 0;
const pyRound = (x: number): number => Math.trunc(round(x));

export interface ArmSweep {
  side: Arm;            // anatomical side of the arm as labelled by the detector
  sweep_deg: number;    // max |monotonic rotation| inside the window
  peak_speed: number;   // deg/s
  start_frame: number;
  end_frame: number;
  peak_frame: number;
  direction: number;    // +1 / -1 rotation sense in image coordinates
}

export interface TrackScore {
  track: number;
  shot: number;
  n: number;
  first: number;
  last: number;
  median_height: number;
  sweep: ArmSweep | null;
  overhead_frames: number;
  score: number;
  legs_visibility: number;
  /** how completely an arm went up and over (`overTop`), 0 to 4 */
  over_top: number;
}

export interface TrackScoreDict {
  track: number; shot: number; frames: number; first: number; last: number; median_height_px: number;
  overhead_frames: number; score: number; legs_visibility: number;
  sweep?: { arm: Arm; sweep_deg: number; peak_speed_dps: number; peak_frame: number; start_frame: number; end_frame: number };
}

/** TrackScore.to_dict */
export function trackScoreDict(ts: TrackScore): TrackScoreDict {
  const d: TrackScoreDict = {
    track: ts.track, shot: ts.shot, frames: ts.n, first: ts.first, last: ts.last,
    median_height_px: round(ts.median_height, 1), overhead_frames: ts.overhead_frames,
    score: round(ts.score, 2), legs_visibility: round(ts.legs_visibility, 2),
  };
  if (ts.sweep) {
    const s = ts.sweep;
    d.sweep = { arm: s.side, sweep_deg: round(s.sweep_deg, 1), peak_speed_dps: round(s.peak_speed, 1),
      peak_frame: s.peak_frame, start_frame: s.start_frame, end_frame: s.end_frame };
  }
  return d;
}

export function armAngles(dets: Detection[], sh: number, wr: number, minConf = 0.25): [number[], number[]] {
  const frames: number[] = [], ang: number[] = [];
  for (const d of dets) {
    if (d.kcs[sh] >= minConf && d.kcs[wr] >= minConf) {
      const vx = d.kps[wr][0] - d.kps[sh][0], vy = d.kps[wr][1] - d.kps[sh][1];
      const h = Math.max(d.box[3] - d.box[1], 1.0);
      if (Math.sqrt(vx * vx + vy * vy) < 0.08 * h) continue;   // wrist on top of shoulder: angle undefined
      frames.push(d.frame);
      ang.push(Math.atan2(vy, vx));
    }
  }
  return [frames, ang];
}

export function bestSweep(dets: Detection[], fps: number, side: Arm, peakInside = false): ArmSweep | null {
  const [sh, wr] = side === "left" ? [L_SH, L_WR] : [R_SH, R_WR];
  const [f, a] = armAngles(dets, sh, wr);
  if (f.length < 5) return null;
  const maxGap = Math.max(2, pyRound(0.1 * fps));
  const steps: [number, number, number][] = [];   // (frame_from, frame_to, dtheta)
  for (let i = 1; i < f.length; i++) {
    const gap = f[i] - f[i - 1];
    if (gap > maxGap) continue;
    const d = pyMod(a[i] - a[i - 1] + Math.PI, 2 * Math.PI) - Math.PI;
    if (Math.abs(d) > radians(110) * gap) continue;   // implausible jump (keypoint swap / misdetection)
    steps.push([f[i - 1], f[i], d]);
  }
  if (steps.length < 4) return null;
  const win = Math.max(6, pyRound(0.7 * fps));
  let best: [number, number, number] | null = null;
  for (let j = 0; j < steps.length; j++) {
    let total = 0.0;
    for (let k = j; k < steps.length; k++) {
      if (steps[k][1] - steps[j][0] > win) break;
      total += steps[k][2];
      if (best === null || Math.abs(total) > Math.abs(best[0])) best = [total, steps[j][0], steps[k][1]];
    }
  }
  if (best === null) return null;
  const [total, s0, s1] = best;
  const direction = total > 0 ? 1 : -1;
  // peak angular speed over short (~3 frames at 30-60 fps) windows, in the sweep direction; a window always holds at
  // least one step so a strided scan (steps spanning several frames) still measures speed
  const pw = Math.max(3, pyRound(0.05 * fps));
  let peak = 0.0, peakF = s0;
  for (let j = 0; j < steps.length; j++) {
    // the fastest moment of this sweep: the arm can turn faster somewhere else in the clip (the other way in the
    // follow-through, or on a misread frame), and that is not when the ball is bowled
    if (peakInside && (steps[j][0] < s0 || steps[j][1] > s1)) continue;
    let acc = 0.0, k = j;
    while (k < steps.length && (!peakInside || steps[k][1] <= s1) && (k === j || steps[k][1] - steps[j][0] <= pw)) {
      acc += steps[k][2];
      k += 1;
    }
    const dt = (steps[k - 1][1] - steps[j][0]) / fps;
    if (dt > 0 && (acc * direction) / dt > peak) {
      peak = (acc * direction) / dt;
      peakF = Math.floor((steps[j][0] + steps[k - 1][1]) / 2);
    }
  }
  return { side, sweep_deg: degrees(Math.abs(total)), peak_speed: degrees(peak), start_frame: s0, end_frame: s1,
    peak_frame: peakF, direction };
}

/** Frames with a wrist clearly above the head. */
export function overhead(dets: Detection[]): number {
  let n = 0;
  for (const d of dets) {
    const h = Math.max(d.box[3] - d.box[1], 1.0);
    const headY = d.kcs[NOSE] > 0.3 ? d.kps[NOSE][1] : d.box[1] + 0.08 * h;
    for (const wr of [L_WR, R_WR]) {
      if (d.kcs[wr] > 0.3 && d.kps[wr][1] < headY - 0.05 * h) { n += 1; break; }
    }
  }
  return n;
}

export function scoreTracks(tracks: Map<number, Detection[]>, shot: number, fps: number, frameH: number,
  stride = 1, peakInside = false): TrackScore[] {
  const out: TrackScore[] = [];
  const minLen = Math.max(5, pyRound((0.5 * fps) / stride));
  for (const [tid, dets] of tracks) {
    if (dets.length < minLen) continue;
    const hs = dets.map((d) => d.box[3] - d.box[1]);
    const sweeps = [bestSweep(dets, fps, "left", peakInside), bestSweep(dets, fps, "right", peakInside)].filter((s): s is ArmSweep => !!s);
    const sweep = sweeps.length ? sweeps.reduce((m, s) => (s.sweep_deg > m.sweep_deg ? s : m)) : null;
    const over = overhead(dets);
    let score = 0.0;
    if (sweep) {
      // sweep >= ~240 deg with a fast peak is the delivery; saturate to avoid rewarding noise
      score += (Math.min(sweep.sweep_deg, 380.0) / 100.0) * 2.0;
      score += Math.min(sweep.peak_speed, 1500.0) / 500.0;
    }
    score += Math.min(over, 6) * 0.15;
    const medH = npMedian(hs);
    if (medH / frameH < 0.06) score *= 0.5;   // too small to analyse reliably anyway
    const meanConf = dets.reduce((s, d) => s + (d.kcs[L_SH] + d.kcs[R_SH] + d.kcs[L_HIP] + d.kcs[R_HIP]) / 4, 0) / dets.length;
    score *= 0.5 + 0.5 * Math.min(1.0, meanConf / 0.7);
    // A delivery we can analyse shows the whole body: feet/knees must be visible around the arm sweep.
    // (Waist-up close-ups of celebrating players also wave their arms, but never show the legs.)
    const legs = sweep ? legsVisibility(dets, sweep, fps) : 0.0;
    score *= 0.15 + 0.85 * legs;
    // a batter's swing sweeps the arms just as fast, but with both hands on the bat: wrists together through
    // ~all of it (a club batter: 100%; a bowler filmed from behind, arms overlapping in the image: ~75%)
    if (sweep && twoHanded(dets, sweep) > 0.9) score *= 0.3;
    // a bowler has one arm up at a time. Both wrists above the head through the turn is someone pulling a jumper
    // off, signalling or appealing (an umpire taking his jumper off read as a 354 degree sweep and was analysed)
    if (sweep && bothArmsUp(dets, sweep, fps, stride)) score *= SELECT.bothUp;
    out.push({ track: tid, shot, n: dets.length, first: dets[0].frame, last: dets[dets.length - 1].frame,
      median_height: medH, sweep, overhead_frames: over, score, legs_visibility: legs, over_top: sweep ? overTop(dets, sweep, fps) : 0 });
  }
  return out.sort((p, q) => q.score - p.score);   // stable, like Python's sorted
}

/** (switches for the accuracy loop) `on`: the rule below in `overTheTop`. `not`: under this the followed person's arm did
 * not go up and over. `is`: from this on, another person's did. */
export const OVER = { on: true, not: 2.6, is: 3.1, list: true };

const median = (a: number[]): number => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

/** How completely one arm went up and over near the sweep, 0 to 4: a point each for the hand rising 0.6 of the body's
 * height in the half second up to its highest, falling 0.5 of it in the 0.35 s after, being 0.25 of it above the
 * shoulder at the top, and passing the top at 3 body heights a second (each in proportion, up to one); less 5 points
 * per body height that the OTHER hand is higher than just under its own shoulder (both arms up is a jumper coming off,
 * an appeal, or a bat). Turning alone does not tell a bowler from a batter or a fielder: this does. */
export function overTop(dets: Detection[], sweep: ArmSweep, fps: number): number {
  let best = 0;
  const lo = sweep.start_frame - 0.35 * fps, hi = sweep.end_frame + 0.35 * fps;
  for (const [sh, wr, osh, owr] of [[L_SH, L_WR, R_SH, R_WR], [R_SH, R_WR, L_SH, L_WR]]) {
    const L = dets.filter((d) => d.kcs[sh] >= 0.25 && d.kcs[wr] >= 0.25);
    if (L.length < 4) continue;
    const up = L.map((d) => d.kps[sh][1] - d.kps[wr][1]);
    for (let i = 0; i < L.length; i++) {
      const f = L[i].frame;
      if (f < lo || f > hi) continue;
      const near = (s: number) => (d: Detection) => Math.abs(d.frame - f) <= s * fps;
      const h = median(L.filter(near(0.4)).map((d) => d.box[3] - d.box[1]));
      if (!(h > 0) || up[i] < 0.12 * h) continue;
      if (L.some((d, j) => Math.abs(d.frame - f) <= 0.25 * fps && (up[j] > up[i] || (up[j] === up[i] && j < i)))) continue;
      let before = up[i], after = up[i], speed = 0;
      for (let j = 0; j < L.length; j++) {
        const g = L[j].frame;
        if (g < f && g >= f - 0.5 * fps) before = Math.min(before, up[j]);
        if (g > f && g <= f + 0.35 * fps) after = Math.min(after, up[j]);
        if (j && Math.abs(g - f) <= 0.13 * fps && g - L[j - 1].frame <= Math.max(2, 0.1 * fps)) {
          const a = L[j - 1].kps, b = L[j].kps;
          speed = Math.max(speed, Math.hypot((b[wr][0] - b[sh][0]) - (a[wr][0] - a[sh][0]), (b[wr][1] - b[sh][1]) - (a[wr][1] - a[sh][1]))
            / h / ((g - L[j - 1].frame) / fps));
        }
      }
      let other = Infinity;
      const back = Math.max(1, pyRound(0.08 * fps)), fwd = Math.max(1, pyRound(0.05 * fps));
      const hb = median(dets.filter(near(0.5)).map((d) => d.box[3] - d.box[1]));
      for (const d of dets) if (d.frame >= f - back && d.frame <= f + fwd) other = Math.min(other, (d.kps[osh][1] - d.kps[owr][1]) / hb);
      best = Math.max(best, Math.min((up[i] - before) / h, 0.6) / 0.6 + Math.min((up[i] - after) / h, 0.5) / 0.5
        + Math.min(up[i] / h, 0.25) / 0.25 + Math.min(speed, 3) / 3 - Math.max(0, other + 0.05) * 5);
    }
  }
  return best;
}

/** When the arm of the person chosen did not go up and over, and another person's did, that other person is the bowler:
 * a batter's swing or a fielder's half-raised arm turns as far as a delivery does. Someone whose arm did not go over is
 * then not offered as another delivery either. */
export function overTheTop(deliveries: TrackScore[], pool: TrackScore[]): TrackScore[] {
  if (!OVER.on || !deliveries.length) return deliveries;
  let out = deliveries;
  if (out[0].over_top < OVER.not) {
    const r = pool.filter((s) => s !== out[0] && s.over_top >= OVER.is && s.legs_visibility >= 0.5 && (isDelivery(s) || nearDelivery(s)))
      .sort((a, b) => b.over_top - a.over_top)[0];
    if (r) out = [r, ...out.filter((d) => d !== r)];
  }
  // (a clip in slow motion whose speed was not set reads low for everyone: then nobody is dropped)
  return OVER.list && out[0].over_top >= OVER.not ? out.filter((d, i) => i === 0 || d.over_top >= OVER.not) : out;
}

export function legsVisibility(dets: Detection[], sweep: ArmSweep, fps: number): number {
  const lo = sweep.start_frame - Math.trunc(0.5 * fps);
  const hi = sweep.end_frame + Math.trunc(0.2 * fps);
  const window = dets.filter((d) => lo <= d.frame && d.frame <= hi);
  if (!window.length) return 0.0;
  let ok = 0;
  for (const d of window) {
    const ankles = Math.max(d.kcs[15], d.kcs[16]);
    const knees = Math.max(d.kcs[13], d.kcs[14]);
    ok += ankles > 0.35 && knees > 0.35 ? 1 : 0;
  }
  return ok / window.length;
}

/** Share of the arm sweep with both wrists together (< 12% of height apart): both hands on a bat. */
export function twoHanded(dets: Detection[], sweep: ArmSweep): number {
  let n = 0, together = 0;
  for (const d of dets) {
    if (d.frame < sweep.start_frame || d.frame > sweep.end_frame || d.kcs[L_WR] <= 0.3 || d.kcs[R_WR] <= 0.3) continue;
    n++;
    const h = Math.max(d.box[3] - d.box[1], 1.0);
    if (Math.hypot(d.kps[L_WR][0] - d.kps[R_WR][0], d.kps[L_WR][1] - d.kps[R_WR][1]) < 0.12 * h) together++;
  }
  return n >= 3 ? together / n : 0.0;
}

/** Frames of the arm sweep with both wrists above the head, and with exactly one (as `overhead` reads "above"). */
export function armsUp(dets: Detection[], sweep: ArmSweep): [number, number] {
  let both = 0, one = 0;
  for (const d of dets) {
    if (d.frame < sweep.start_frame || d.frame > sweep.end_frame) continue;
    const h = Math.max(d.box[3] - d.box[1], 1.0);
    const headY = d.kcs[NOSE] > 0.3 ? d.kps[NOSE][1] : d.box[1] + 0.08 * h;
    const l = d.kcs[L_WR] > 0.3 && d.kps[L_WR][1] < headY - 0.05 * h, r = d.kcs[R_WR] > 0.3 && d.kps[R_WR][1] < headY - 0.05 * h;
    if (l && r) both++; else if (l || r) one++;
  }
  return [both, one];
}

/** Both wrists above the head for a tenth of a second of the sweep (two scanned frames at least), and for at least
 * as long as one wrist alone was. A bowler's front arm is on its way down as the bowling arm comes over, so the two
 * are overhead together for a frame or two at most, against many frames with one. */
export function bothArmsUp(dets: Detection[], sweep: ArmSweep, fps: number, stride = 1): boolean {
  const [both, one] = armsUp(dets, sweep);
  return both >= Math.max(2, pyRound((0.1 * fps) / stride)) && both >= one;
}

export function isDelivery(ts: TrackScore): boolean {
  const s = ts.sweep;
  return !!(s && s.sweep_deg >= 200 && s.peak_speed >= 450);
}

/** The ball is bowled before it is played. A batter lifting and swinging the bat turns the arms through as wide an
 * arc as a bowler does, and can outscore the bowler; but the swing comes a fraction of a second after the release.
 * So when a second person, in the picture at the same time, made a comparable arm sweep 0.25 to 1.2 s before the
 * top-scoring one, that earlier person is the bowler and the top scorer is the batter. `list` is best first. */
export function bowlerFirst(list: TrackScore[], stride: number, fps: number): TrackScore[] {
  const top = list[0];
  if (!top?.sweep) return list;
  const earlier = list.find((d) => d !== top && !!d.sweep && d.shot === top.shot && d.track !== top.track && d.score >= 0.6 * top.score
    && d.legs_visibility >= 0.5 && Math.min(d.last, top.last) - Math.max(d.first, top.first) >= 5 * stride
    && top.sweep!.peak_frame - d.sweep.peak_frame >= 0.25 * fps && top.sweep!.peak_frame - d.sweep.peak_frame <= 1.2 * fps);
  return earlier ? [earlier, ...list.filter((d) => d !== earlier)] : list;
}

/** (switches for the accuracy loop) `bothUp`: what a track's score is multiplied by when both its arms were up through
 * the sweep (1 = rule off). `offer`: people just short of a delivery are offered as further candidates. */
export const SELECT = { near: true, bothUp: 0.3, offer: false };

/** The deliveries, best first, with the bowler brought to the front by `bowlerFirst`. `scores` is everyone.
 * The rule can also bring forward a bowler whose own sweep fell just short of a delivery's 200 degrees: on a heavily
 * compressed broadcast clip the bowler read 185 degrees and the batter 241, so the bowler was not among the
 * deliveries at all and the batter's shot was analysed. 150 degrees at a delivery's speed is enough here, since
 * everything else the rule asks of the earlier person still has to hold. */
export function bowlerLead(deliveries: TrackScore[], scores: TrackScore[], stride: number, fps: number): TrackScore[] {
  const near = scores.filter((s) => !deliveries.includes(s) && nearDelivery(s));
  const lead = SELECT.near ? bowlerFirst([deliveries[0], ...near], stride, fps)[0] : deliveries[0];
  return lead !== deliveries[0] ? [lead, ...deliveries] : bowlerFirst(deliveries, stride, fps);
}

/** A sweep just short of a delivery's 200 degrees, at a delivery's speed. */
const nearDelivery = (s: TrackScore): boolean => !!s.sweep && s.sweep.sweep_deg >= 150 && s.sweep.peak_speed >= 450;

/** `list` with the delivery the user picked and where it is in it: put at the end when today's rules no longer offer it
 * (`everyone` is searched then). Null when nobody in the video matches. */
export function withPick(list: TrackScore[], everyone: TrackScore[], pick: DeliveryPick, fps: number): [TrackScore[], number] | null {
  const key = (s: TrackScore) => ({ shot: s.shot, track: s.track, peak: s.sweep?.peak_frame ?? null });
  const at = findPick(list.map(key), pick, fps), own = at >= 0 && list[at].track === pick.track;
  const far = own ? -1 : findPick(everyone.map(key), pick, fps);
  // (someone else swinging at the same moment is taken only when the person picked is not to be found)
  if (far >= 0 && (at < 0 || everyone[far].track === pick.track)) return [[...list, everyone[far]], list.length];
  return at >= 0 ? [list, at] : null;
}

/** The candidates offered to the user: the deliveries as ordered, then everyone in `scores` (best first) whose sweep
 * fell just short of a delivery. The first answer does not change. When the real bowler's sweep was read short (168
 * and 188 degrees on two club clips where a fielder and an umpire were analysed instead) he was not in the list at
 * all, so "Other deliveries" could not reach him; now he is one tap away. */
// (Off: every candidate is shown and counted as a delivery ("This video has 2 deliveries", "Analyse the other 1"),
// and on 73 stored clips this offered four people who were not bowling against two bowlers it recovered. It needs its
// own "is this the bowler?" wording before it is switched on.)
export function offerNear(deliveries: TrackScore[], scores: TrackScore[]): TrackScore[] {
  if (!SELECT.offer) return deliveries;
  return [...deliveries, ...scores.filter((s) => !deliveries.includes(s) && nearDelivery(s))];
}

/** What the followed person did around the release, in body heights (`bodyH` pixels): `lift`, the bowling wrist's
 * highest above its shoulder within three frames of the release; `stride`, the feet's widest apart in the 0.4 s up to
 * it; `anyLift`, either wrist's highest above its own shoulder from 0.5 s before the release to 0.1 s after;
 * `apart`, the two wrists' furthest from each other from 0.3 s before the release to 0.1 s after. */
export interface DeliverySigns { lift: number; stride: number; anyLift: number; apart: number }

export function deliverySigns(kp: number[][][], bodyH: number, br: number, fps: number, sh: number, wr: number): DeliverySigns {
  const T = kp.length, d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let lift = -Infinity, stride = 0, anyLift = -Infinity, apart = 0;
  for (let t = Math.max(0, br - 3); t <= Math.min(T - 1, br + 3); t++) lift = Math.max(lift, (kp[t][sh][1] - kp[t][wr][1]) / bodyH);
  for (let t = Math.max(0, br - Math.round(0.4 * fps)); t <= Math.min(T - 1, br); t++) stride = Math.max(stride, d(kp[t][15], kp[t][16]) / bodyH);
  const hi = Math.min(T - 1, br + Math.round(0.1 * fps));
  for (let t = Math.max(0, br - Math.round(0.5 * fps)); t <= hi; t++)
    anyLift = Math.max(anyLift, (kp[t][L_SH][1] - kp[t][L_WR][1]) / bodyH, (kp[t][R_SH][1] - kp[t][R_WR][1]) / bodyH);
  for (let t = Math.max(0, br - Math.round(0.3 * fps)); t <= hi; t++) apart = Math.max(apart, d(kp[t][L_WR], kp[t][R_WR]) / bodyH);
  return { lift, stride, anyLift, apart };
}

/** (switches for the accuracy loop) The bars of `notADelivery`. `noSwing` and `together` switch its second and third
 * rule; `sure` is the release confidence under which the release counts as "no clear arm swing was read" (the same
 * 0.5 under which the measurements at the release are already shown as estimates). */
export const DELIVERY = { lift: 0.2, stride: 0.15, noSwing: true, together: true, sure: 0.5, apart: 0.3 };

/** Why the followed person is not bowling, or null when nothing says so. `brConf` is the release's confidence, or
 * null when the user placed the release (then only the first rule is asked).
 * - "still": the bowling hand never a fifth of the body's height above the shoulder and the feet never 0.15 of it
 *   apart: someone standing (the rule the app already had).
 * - "no_swing": no clear arm swing was read at the release, and neither hand got a fifth of the body's height above
 *   its shoulder in the half second up to it: someone walking has the stride that passes the first rule. Measured on
 *   the stored real and rendered clips: fires on one, a fielder walking away while the video fades out (neither hand
 *   above 0.11); where the bowler is followed the lowest with an unsure release is 0.29 (a nets bowler from behind).
 * - "together": no clear arm swing was read, and the two hands were never 0.3 of the body's height apart from 0.3 s
 *   before the release to just after: both hands on a bat. Fires on one stored clip, a batter's shot (0.22); where
 *   the bowler is followed the lowest with an unsure release is 0.63, and 0.25 over all (that one's swing was clear). */
export function notADelivery(s: DeliverySigns, brConf: number | null): "still" | "no_swing" | "together" | null {
  if (s.lift < DELIVERY.lift && s.stride < DELIVERY.stride) return "still";
  if (brConf === null || brConf >= DELIVERY.sure) return null;
  if (DELIVERY.noSwing && s.anyLift < DELIVERY.lift) return "no_swing";
  if (DELIVERY.together && s.apart < DELIVERY.apart) return "together";
  return null;
}
