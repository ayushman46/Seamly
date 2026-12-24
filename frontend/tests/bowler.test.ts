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
import { SELECT, armsUp, bothArmsUp, offerNear } from "../src/engine/bowler";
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
    median_height: 300, overhead_frames: 3, score, legs_visibility: 1,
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
