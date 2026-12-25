/** Parity of engine/bowler.ts with Python cases: the fixture bowler's track plus a static umpire, a waist-up arm
 * waver, a short track and a tiny distant person, as float64 and float32 detections, scanned at stride 1 and 2. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FIXTURES } from "./fixtures";
import { bestSweep, isDelivery, scoreTracks, trackScoreDict } from "../src/engine/bowler";
import type { ArmSweep, Detection } from "../src/engine/bowler";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const CASES: Any = JSON.parse(readFileSync(join(__dirname, "fixtures", "pose_events_bowler_cases.json"), "utf8"));
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

function sweepClose(a: ArmSweep | null, b: Any, tol: number) {
  if (b === null) return expect(a).toBeNull();
  expect(a).not.toBeNull();
  const { sweep_deg, peak_speed, ...rest } = a!;
  const { sweep_deg: bd, peak_speed: bp, ...brest } = b;
  expect(rest).toEqual(brest);
  expect(rel(sweep_deg, bd)).toBeLessThan(tol);
  expect(rel(peak_speed, bp)).toBeLessThan(tol);
}

describe.each(FIXTURES)("bowler parity: %s", (name) => {
  const { tracks: raw, cases } = CASES.bowler[name];
  it.each((cases as Any[]).map((c) => [c.dtype, c.stride, c]))("%s detections, stride %i", (dtype, stride, c: Any) => {
    // Python's float32 detections hold exactly the fround of the stored float64 values
    const cast = dtype === "float32" ? Math.fround : (v: number) => v;
    const tracks = new Map<number, Detection[]>(Object.entries(raw as Record<string, Any[]>).map(([k, ds]) => [Number(k),
      ds.filter((_, i) => i % stride === 0).map((d) => ({ ...d, box: d.box.map(cast), kps: d.kps.map((p: number[]) => p.map(cast)),
        kcs: d.kcs.map(cast) }))]));
    // float64: identical arithmetic; float32: Python's arm vectors and atan2 are float32 (~1e-6 relative on speeds)
    const tol = dtype === "float64" ? 1e-9 : 1e-5;
    for (const [k, [l, r]] of Object.entries(c.sweeps as Record<string, Any[]>)) {
      sweepClose(bestSweep(tracks.get(Number(k))!, c.fps, "left"), l, tol);
      sweepClose(bestSweep(tracks.get(Number(k))!, c.fps, "right"), r, tol);
    }
    const scores = scoreTracks(tracks, 0, c.fps, c.frame_h, stride);
    expect(scores.map((s) => s.track)).toEqual(c.scores.map((s: Any) => s.track));   // same ranking
    scores.forEach((s, i) => {
      const e = c.scores[i];
      expect([s.n, s.first, s.last, s.overhead_frames, isDelivery(s)])
        .toEqual([e.n, e.first, e.last, e.overhead_frames, e.is_delivery]);
      expect(rel(s.legs_visibility, e.legs_visibility)).toBeLessThan(1e-11);
      expect(rel(s.score, e.score)).toBeLessThan(tol);
      expect(rel(s.median_height, e.median_height)).toBeLessThan(tol);
      sweepClose(s.sweep, e.sweep, tol);
      expect(trackScoreDict(s)).toEqual(e.dict);
    });
  });
});

// ---- made-up people: who is, and is not, a bowler ----
import { DELIVERY, SELECT, armsUp, bothArmsUp, deliverySigns, notADelivery, offerNear, OVER, overTheTop, overTop } from "../src/engine/bowler";
import type { TrackScore } from "../src/engine/bowler";

/** A standing person 300 px tall whose right wrist turns a full circle about the shoulder in 12 frames (30 a second).
 * `left` places the left wrist: "down" by the hip, or "mirror" = moving with the right one, as when both hands lift
 * something over the head. */
function turner(left: "down" | "mirror"): Detection[] {
  const out: Detection[] = [];
  for (let f = 0; f <= 20; f++) {
    const th = (90 + 30 * Math.min(12, Math.max(0, f - 4))) * Math.PI / 180;
    const kps = Array.from({ length: 17 }, () => [150, 200]);
    kps[0] = [150, 120];
    kps[5] = [140, 160]; kps[6] = [160, 160];
    kps[10] = [160 + 70 * Math.cos(th), 160 + 70 * Math.sin(th)];
    kps[9] = left === "down" ? [135, 250] : [140 - 70 * Math.cos(th), 160 + 70 * Math.sin(th)];
    kps[11] = [140, 260]; kps[12] = [160, 260]; kps[13] = [140, 330]; kps[14] = [160, 330]; kps[15] = [140, 390]; kps[16] = [160, 390];
    out.push({ frame: f, track: 1, box: [100, 100, 200, 400], conf: 0.9, kps, kcs: new Array(17).fill(0.9) });
  }
  return out;
}

describe("both arms up through the sweep is not a delivery", () => {
  const score = (dets: Detection[], factor: number) => {
    const was = SELECT.bothUp; SELECT.bothUp = factor;
    try { return scoreTracks(new Map([[1, dets]]), 0, 30, 720, 1, true)[0]; } finally { SELECT.bothUp = was; }
  };

  it("counts frames with both wrists above the head, and with one", () => {
    const one = turner("down"), two = turner("mirror");
    const sw = score(one, 1).sweep!;
    expect(sw.sweep_deg).toBeGreaterThan(300);
    expect(armsUp(one, sw)).toEqual([0, 3]);
    expect(armsUp(two, score(two, 1).sweep!)).toEqual([3, 0]);
  });

  it("leaves a bowler, one arm over at a time, as scored", () => {
    const dets = turner("down");
    expect(bothArmsUp(dets, score(dets, 1).sweep!, 30)).toBe(false);
    expect(score(dets, 0.3).score).toBe(score(dets, 1).score);
  });

  it("marks down a person lifting both hands over the head together", () => {
    const dets = turner("mirror");
    expect(bothArmsUp(dets, score(dets, 1).sweep!, 30)).toBe(true);
    expect(score(dets, 0.3).score).toBeCloseTo(0.3 * score(dets, 1).score, 9);
    expect(score(dets, SELECT.bothUp).score).toBeLessThan(0.5 * score(turner("down"), SELECT.bothUp).score);
  });

  it("needs a tenth of a second of it: a strided scan sees fewer frames, a faster camera must see more", () => {
    const dets = turner("mirror"), sw = score(dets, 1).sweep!;
    expect(bothArmsUp(dets, sw, 30, 2)).toBe(true);    // 2 scanned frames are enough
    expect(bothArmsUp(dets, sw, 60, 1)).toBe(false);   // 3 frames at 60 a second is a twentieth of a second
  });
});

describe("near-deliveries can be offered after the deliveries", () => {
  // (the shipped setting is off: see SELECT.offer in bowler.ts)
  beforeEach(() => { SELECT.offer = true; });
  afterEach(() => { SELECT.offer = false; });
  const ts = (track: number, deg: number, dps: number, score: number): TrackScore => ({ track, shot: 0, n: 50, first: 0, last: 49,
    median_height: 300, overhead_frames: 3, score, legs_visibility: 1, over_top: 4,
    sweep: { side: "right", sweep_deg: deg, peak_speed: dps, start_frame: 10, end_frame: 20, peak_frame: 15 + 40 * track, direction: 1 } });
  const delivery = ts(1, 300, 1500, 10), short = ts(2, 170, 1100, 6), slow = ts(3, 170, 300, 5), small = ts(4, 120, 1100, 4);
  const still: TrackScore = { ...ts(5, 0, 0, 1), sweep: null };
  const scores = [delivery, short, slow, small, still];

  it("adds a sweep of 150 degrees or more at a delivery's speed, and nobody else", () => {
    expect(offerNear([delivery], scores).map((s) => s.track)).toEqual([1, 2]);
  });

  it("keeps the first answer and the order of the deliveries, and lists nobody twice", () => {
    const d2 = ts(6, 250, 900, 8);
    expect(offerNear([d2, delivery], [delivery, d2, short]).map((s) => s.track)).toEqual([6, 1, 2]);
    expect(offerNear([short], [short, slow, small, still]).map((s) => s.track)).toEqual([2]);
  });

  it("can be switched off", () => {
    const was = SELECT.offer; SELECT.offer = false;
    try { expect(offerNear([delivery], scores)).toEqual([delivery]); } finally { SELECT.offer = was; }
  });
});

describe("is the followed person bowling? (deliverySigns, notADelivery)", () => {
  // a stick figure 200 px tall (shoulders at y 100, hips 180, ankles 260: body height 160 / 0.8 = 200), 30 frames a second
  const H = 200, FPS = 30, BR = 20;
  type Pose = { lw: [number, number]; rw: [number, number]; feet?: number };
  const frame = (p: Pose): number[][] => {
    const k = Array.from({ length: 17 }, () => [100, 100]);
    k[5] = [110, 100]; k[6] = [90, 100]; k[9] = [110 + p.lw[0], 100 + p.lw[1]]; k[10] = [90 + p.rw[0], 100 + p.rw[1]];
    k[11] = [108, 180]; k[12] = [92, 180]; k[15] = [100 + (p.feet ?? 0) / 2, 260]; k[16] = [100 - (p.feet ?? 0) / 2, 260];
    return k;
  };
  const clip = (at: (t: number) => Pose) => Array.from({ length: 30 }, (_, t) => frame(at(t)));
  const signs = (kp: number[][][]) => deliverySigns(kp, H, BR, FPS, 6, 10);
  // a bowler: right hand 0.4 of the body above the shoulder at release, left hand down at the hip, a 0.4 stride
  const bowler = clip((t) => ({ rw: [0, t >= 18 && t <= 22 ? -80 : 60], lw: [0, 70], feet: t >= 12 && t <= 20 ? 80 : 20 }));
  // walking: hands by the hips, the right one coming up to the face (0.1 above the shoulder), a 0.22 step
  const walker = clip((t) => ({ rw: [10, t >= 16 ? -20 : 70], lw: [0, 70], feet: t % 8 < 4 ? 44 : 10 }));
  // a batter: both hands on the handle, lifted 0.25 above the shoulders then swung down, feet 0.13 apart
  const batter = clip((t) => ({ rw: [14, t < 17 ? 40 : t < 21 ? -50 : 60], lw: [-2, t < 17 ? 44 : t < 21 ? -46 : 64], feet: 26 }));
  // standing: nothing moves
  const stander = clip(() => ({ rw: [0, 70], lw: [0, 70], feet: 20 }));

  it("measures the four signs in body heights", () => {
    const s = signs(bowler);
    expect(s.lift).toBeCloseTo(0.4, 6); expect(s.stride).toBeCloseTo(0.4, 6); expect(s.anyLift).toBeCloseTo(0.4, 6);
    expect(s.apart).toBeCloseTo(Math.hypot(20, 150) / H, 6);
    const w = signs(walker);
    expect(w.anyLift).toBeCloseTo(0.1, 6); expect(w.stride).toBeCloseTo(0.22, 6);
    expect(signs(batter).apart).toBeLessThan(0.05);
  });

  it("looks only near the release: a hand that was up a second earlier does not count", () => {
    const early = clip((t) => ({ rw: [0, t < 3 ? -80 : 60], lw: [0, 70], feet: 44 }));
    expect(signs(early).anyLift).toBeLessThan(0);
    // and a clip that ends at the release frame, or starts on it, is read without running off its ends
    expect(Number.isFinite(deliverySigns(bowler, H, 29, FPS, 6, 10).apart)).toBe(true);
    expect(Number.isFinite(deliverySigns(bowler, H, 0, FPS, 6, 10).lift)).toBe(true);
  });

  it("a bowler is a delivery whatever the release confidence", () => {
    for (const c of [0.15, 0.27, 0.9, null]) expect(notADelivery(signs(bowler), c)).toBeNull();
  });

  it("someone standing still is not a delivery, with any release confidence, also a user-placed release", () => {
    for (const c of [0.2, 0.95, null]) expect(notADelivery(signs(stander), c)).toBe("still");
  });

  it("someone walking with no clear arm swing is not a delivery; with a clear swing or a user-placed release nothing is said", () => {
    expect(notADelivery(signs(walker), 0.27)).toBe("no_swing");
    expect(notADelivery(signs(walker), 0.49)).toBe("no_swing");
    expect(notADelivery(signs(walker), 0.5)).toBeNull();
    expect(notADelivery(signs(walker), 0.9)).toBeNull();
    expect(notADelivery(signs(walker), null)).toBeNull();
  });

  it("both hands together with no clear arm swing is a batter; with a clear swing nothing is said", () => {
    expect(signs(batter).anyLift).toBeGreaterThan(0.2);   // the bat is lifted: the walking rule does not answer for it
    expect(notADelivery(signs(batter), 0.27)).toBe("together");
    expect(notADelivery(signs(batter), 0.8)).toBeNull();
    expect(notADelivery(signs(batter), null)).toBeNull();
  });

  it("a bowler whose release was unsure but whose hands part or rise is left alone", () => {
    // from behind, the arm foreshortened: bowling hand only 0.1 above the shoulder, but the front arm reached 0.3 up
    const behind = clip((t) => ({ rw: [0, t >= 18 ? -20 : 50], lw: [0, t >= 8 && t <= 14 ? -60 : 70], feet: 50 }));
    expect(signs(behind).lift).toBeLessThan(0.2);
    expect(notADelivery(signs(behind), 0.2)).toBeNull();
  });

  it("each of the two rules can be switched off", () => {
    const was = { ...DELIVERY };
    try {
      DELIVERY.noSwing = false;
      expect(notADelivery(signs(walker), 0.27)).toBeNull();
      expect(notADelivery(signs(batter), 0.27)).toBe("together");
      DELIVERY.noSwing = true; DELIVERY.together = false;
      expect(notADelivery(signs(batter), 0.27)).toBeNull();
      expect(notADelivery(signs(walker), 0.27)).toBe("no_swing");
      expect(notADelivery(signs(stander), 0.27)).toBe("still");
    } finally { Object.assign(DELIVERY, was); }
  });
});

describe("the bowler's arm goes up and over (overTop, overTheTop)", () => {
  const score = (dets: Detection[]) => scoreTracks(new Map([[1, dets]]), 0, 30, 720, 1, true)[0];
  /** the same person with the right wrist `at(f)` from the shoulder */
  const person = (at: (f: number) => [number, number]): Detection[] => turner("down").map((d) => ({ ...d,
    kps: d.kps.map((p, j) => (j === 10 ? [160 + at(d.frame)[0], 160 + at(d.frame)[1]] : p)) }));

  it("scores a full up-and-over near 4, and an arm turned out in front of the body low", () => {
    const over = score(turner("down"));
    expect(over.over_top).toBeGreaterThan(OVER.is);
    // the hand drops from shoulder height round behind and back: it turns as far, and never goes over
    const low = person((f) => { const th = (30 * Math.min(12, Math.max(0, f - 4))) * Math.PI / 180; return [70 * Math.cos(th), 30 + 40 * Math.sin(th)]; });
    const sw = over.sweep!;
    expect(overTop(low, sw, 30)).toBeLessThan(OVER.not);
  });

  it("marks down both hands going up together", () => {
    const one = score(turner("down"));
    expect(overTop(turner("mirror"), one.sweep!, 30)).toBeLessThan(Math.min(OVER.is, one.over_top - 0.5));
  });

  const ts = (track: number, up: number, o: Partial<TrackScore> = {}, deg = 300): TrackScore => ({ track, shot: 0, n: 50, first: 0, last: 49, median_height: 300,
    overhead_frames: 3, score: 10 - track, legs_visibility: 1, over_top: up, sweep: { side: "right", sweep_deg: deg, peak_speed: 1500, start_frame: 10, end_frame: 20, peak_frame: 15, direction: 1 }, ...o });
  const ids = (d: TrackScore[], pool = d) => overTheTop(d, pool).map((s) => s.track);

  it("follows the person whose arm went over when the first choice's did not", () => {
    const batter = ts(1, 1.9), bowler = ts(2, 3.9, {}, 170);
    expect(ids([batter], [batter, bowler])).toEqual([2]);
  });

  it("keeps the first choice when it went over, when nobody's plainly did, or when the other is out of sight or hardly turned an arm", () => {
    expect(ids([ts(1, 3.2)], [ts(1, 3.2), ts(2, 4)])).toEqual([1]);
    expect(ids([ts(1, 0.6)], [ts(1, 0.6), ts(2, 3.0)])).toEqual([1]);
    expect(ids([ts(1, 1.9)], [ts(1, 1.9), ts(2, 3.9, { legs_visibility: 0.2 }), ts(3, 3.9, {}, 120)])).toEqual([1]);
  });

  it("does not list a batter's shot as a second delivery, and lists a second ball", () => {
    expect(ids([ts(1, 3.8), ts(2, 2.2), ts(3, 3.7)])).toEqual([1, 3]);
    expect(ids([ts(1, 1.0), ts(2, 2.2)])).toEqual([1, 2]);   // (nothing reads as over, as in slow motion not yet set: nobody is dropped)
  });
});
