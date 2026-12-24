/** The bowling-arm, release and selection rules added 2026-12-23 (docs/ACCURACY.md): what each one is for, on made-up
 *  joints small enough to read. The real clips they were measured on are in the private accuracy loop. */
import { describe, expect, it } from "vitest";
import { ARM_RULES, EVENT_RULES, decideBowlingArm, detectEvents, mendWristSpikes, releaseBetween, wristLift } from "../src/engine/events";
import { SELECT, bowlerLead, isDelivery, scoreTracks, type Detection } from "../src/engine/bowler";
import { sideForArm } from "../src/engine/types";

const FPS = 30;
/** A standing figure, 17 COCO keypoints; wrist heights (arm lengths above the shoulder) set per arm. */
function figure(liftR: number, liftL: number): number[][] {
  const p = Array.from({ length: 17 }, () => [100, 100]);
  p[5] = [80, 100]; p[6] = [120, 100]; p[11] = [90, 180]; p[12] = [110, 180];
  p[13] = [90, 230]; p[14] = [110, 230]; p[15] = [90, 280]; p[16] = [110, 280];
  for (const [sh, el, wr, l] of [[6, 8, 10, liftR], [5, 7, 9, liftL]] as const) {
    const a = Math.asin(Math.max(-1, Math.min(1, l)));   // arm straight, 60 px long
    const dx = (sh === 6 ? 1 : -1) * Math.cos(a), dy = -Math.sin(a);
    p[el] = [p[sh][0] + 30 * dx, p[sh][1] + 30 * dy]; p[wr] = [p[sh][0] + 60 * dx, p[sh][1] + 60 * dy];
  }
  return p;
}
const ones = (T: number, v = 1) => Array.from({ length: T }, () => new Array(17).fill(v));
const P0 = (T: number) => Array.from({ length: T }, () => Array.from({ length: 17 }, () => [0, 0, 0]));
/** Wrist height over time: down, up and over at `top`, down again. */
const over = (t: number, top: number, w = 4, peak = 0.95) => Math.max(-0.95, peak - (peak + 0.95) * Math.abs(t - top) / w);
const withRules = <T>(r: Partial<typeof ARM_RULES>, f: () => T): T => { const was = { ...ARM_RULES }; Object.assign(ARM_RULES, r); try { return f(); } finally { Object.assign(ARM_RULES, was); } };

describe("a wrist up for one frame only", () => {
  it("is put back between its neighbours, with its elbow, at any frame rate", () => {
    for (const fps of [25, 60]) {
      const kp = Array.from({ length: 30 }, () => figure(-0.6, -0.9));
      kp[15] = figure(0.7, -0.9);
      const [out, at] = mendWristSpikes(kp, fps);
      expect(at).toEqual([15]);
      expect(wristLift(out, 6, 8, 10, fps)[15]).toBeLessThan(-0.4);
      expect(out[15][9]).toEqual(kp[15][9]);   // the other arm is not touched
    }
  });
  it("leaves a real up-and-over alone, even one that is up for two frames at 25 a second", () => {
    const kp = Array.from({ length: 30 }, (_, t) => figure(t === 15 || t === 16 ? 0.9 : -0.6, -0.9));
    expect(mendWristSpikes(kp, 25)[1]).toEqual([]);
    const swing = Array.from({ length: 40 }, (_, t) => figure(over(t, 20), -0.9));
    expect(mendWristSpikes(swing, 30)[0]).toBe(swing);
  });
});

describe("bowling arm, 2026-12-23 rules", () => {
  it("an arm that is up and over twice half a second apart did not bowl", () => {
    // the left (front) arm reaches up at 20 and is flung up behind at 36; the right arm's swing was barely read
    const T = 60, kp = Array.from({ length: T }, (_, t) => figure(over(t, 28, 3, 0.35), Math.max(over(t, 20), over(t, 36))));
    const [arm, conf, votes, , between] = decideBowlingArm(kp, ones(T), P0(T), FPS, "left", [14, 40], true);
    expect(votes.came_back).toBe(1);
    expect(arm).toBe("right");
    expect(conf).toBeLessThan(0.5);          // and it is said to be unsure
    expect(between).toEqual([20, 36]);       // the release is between the other arm's two tops
    expect(withRules({ again: false }, () => decideBowlingArm(kp, ones(T), P0(T), FPS, "left", [14, 40], true)[0])).toBe("left");
  });
  it("a release found outside the other arm's two tops is put between them", () => {
    expect(releaseBetween([41, 58], 37, 100)).toBe(48);
    expect(releaseBetween([41, 58], 58, 100)).toBeNull();   // inside (or on) them: left where it was found
    expect(releaseBetween([11, 22], 16, 100)).toBeNull();
    expect(releaseBetween(null, 37, 100)).toBeNull();
  });
  it("a bowling arm that goes over once is not counted as coming back", () => {
    const T = 60, kp = Array.from({ length: T }, (_, t) => figure(over(t, 28), t < 24 ? 0.6 : -0.5));
    const [arm, conf, votes, , between] = decideBowlingArm(kp, ones(T), P0(T), FPS, null, [20, 36], true);
    expect([arm, votes.came_back, between]).toEqual(["right", undefined, null]);
    expect(conf).toBeGreaterThanOrEqual(0.75);   // settled by a plain up-and-over: never reported as a coin toss
  });
  it("of two up-and-overs a third of a second apart, the earlier does not bowl when the later is much the stronger", () => {
    // the left wrist, barely seen, bumps up at 20; the right goes over in plain view at 28
    const T = 60, kp = Array.from({ length: T }, (_, t) => figure(over(t, 28, 3), over(t, 20, 3)));
    const kc = ones(T); for (const f of kc) f[9] = 0.417;   // (its swing counts for 0.72 of the other's: 2.7 against 3.8)
    expect(decideBowlingArm(kp, kc, P0(T), FPS, null, [14, 34], true)[2].over_top).toBe(1);
    expect(withRules({ later: false }, () => decideBowlingArm(kp, kc, P0(T), FPS, null, [14, 34], true)[2].over_top)).toBe(-1);
  });
  it("of two as strong as each other, the first bowls, and a first plainly the stronger settles it", () => {
    const T = 60, kp = Array.from({ length: T }, (_, t) => figure(over(t, 28, 3), over(t, 37, 3)));
    expect(decideBowlingArm(kp, ones(T), P0(T), FPS, null, [20, 40], true)[2].over_top).toBe(1);
    const kc = ones(T); for (const f of kc) f[9] = 0.41;   // the trailing arm's swing counts for 0.7 of the first's
    const [arm, conf, votes, clearTop] = decideBowlingArm(kp, kc, P0(T), FPS, "left", [20, 40], true);
    expect([arm, votes.over_top, clearTop]).toEqual(["right", 1, true]);
    expect(conf).toBeGreaterThanOrEqual(0.75);
  });
  it("with no up-and-over in the clip, the wrist that gets plainly higher has a say", () => {
    // the clip starts with the right arm already above the shoulder; the left never is
    const T = 30, kp = Array.from({ length: T }, (_, t) => figure(Math.max(-0.9, 0.95 - 0.2 * Math.abs(t - 4)), -0.5));
    const votes = decideBowlingArm(kp, ones(T), P0(T), FPS, null, [0, 12], true)[2];
    expect([votes.over_top, votes.high_point]).toEqual([0, 1]);
    expect("high_point" in decideBowlingArm(kp, ones(T), P0(T), FPS, null, [0, 12])[2]).toBe(false);   // the reference engine has no such vote
  });
  it("fast and high is judged against the faster arm's speed, not each arm's own", () => {
    // right: up and over, fast. left: high all along and drifting slowly, so "fast" only by its own slow standard
    const T = 50, kp = Array.from({ length: T }, (_, t) => figure(over(t, 28, 5, 0.8), 0.9 + 0.05 * Math.sin(t)));
    expect(decideBowlingArm(kp, ones(T), P0(T), FPS, null, [20, 36], true)[2].fast_high_2d).toBe(1);
    expect(withRules({ oneScale: false }, () => decideBowlingArm(kp, ones(T), P0(T), FPS, null, [20, 36], true)[2].fast_high_2d)).toBe(-1);
  });
});

describe("release, 2026-12-23 rules", () => {
  const run = (kp: number[][][], kc = ones(kp.length), tuned = true) => detectEvents(kp, kc, kp, P0(kp.length), sideForArm("right"), [0, -1, 0], [0, 0, 1], FPS,
    new Array(kp.length).fill(180), [20, 36], 28, null, tuned);
  it("a full up-and-over keeps its confidence; a small lift of the hand loses most of it", () => {
    const full = run(Array.from({ length: 60 }, (_, t) => figure(over(t, 28), -0.9)));
    expect([full.br, full.swing]).toEqual([28, 1]);
    // up to shoulder height and a little over, and slowly down again: not a delivery
    const small = run(Array.from({ length: 60 }, (_, t) => figure(Math.max(-0.2, 0.45 - 0.05 * Math.abs(t - 28)), -0.9)));
    expect(small.swing).toBe(0.3);
    expect(small.confidence.br!).toBeLessThan(0.5 * full.confidence.br!);
    const was = EVENT_RULES.swing; EVENT_RULES.swing = false;
    try { expect(run(Array.from({ length: 60 }, (_, t) => figure(Math.max(-0.2, 0.45 - 0.05 * Math.abs(t - 28)), -0.9))).confidence.br!).toBeGreaterThan(0.6); } finally { EVENT_RULES.swing = was; }
  });
  it("is not judged where the clip ends before the arm has come down, nor for the reference engine", () => {
    expect(run(Array.from({ length: 32 }, (_, t) => figure(over(t, 28), -0.9))).swing).toBeNull();
    expect(run(Array.from({ length: 60 }, (_, t) => figure(over(t, 28), -0.9)), undefined, false).swing).toBeNull();
  });
});

describe("the ball is bowled before it is played, 2026-12-23 rule", () => {
  // two people in one shot at 25 frames a second: person 1 turns an arm through `deg1` around frame 10, person 2
  // (the batter) through 241 degrees around frame 31
  const person = (track: number, x: number, from: number, deg: number): Detection[] => Array.from({ length: 50 }, (_, f) => {
    const a = (Math.min(Math.max(f - from, 0), 10) / 10) * deg * Math.PI / 180 + 0.5;
    const kps = Array.from({ length: 17 }, () => [x + 50, 60]);
    kps[6] = [x + 50, 60]; kps[10] = [x + 50 + 60 * Math.cos(a), 60 + 60 * Math.sin(a)]; kps[5] = [x + 30, 60]; kps[9] = [x + 20, 120];
    return { frame: f, track, conf: 1, box: [x, 0, x + 100, 200], kps, kcs: new Array(17).fill(1) };
  });
  const pick = (deg1: number) => {
    const scores = scoreTracks(new Map([[1, person(1, 0, 5, deg1)], [2, person(2, 400, 26, 241)]]), 0, 25, 400, 1, true);
    return bowlerLead(scores.filter((s) => isDelivery(s)), scores, 1, 25)[0].track;
  };
  it("brings forward a bowler whose own sweep fell a little short of a delivery's", () => {
    expect(pick(185)).toBe(1);
    const was = SELECT.near; SELECT.near = false;
    try { expect(pick(185)).toBe(2); } finally { SELECT.near = was; }
  });
  it("but not someone who only half lifted an arm", () => {
    expect(pick(120)).toBe(2);
  });
});

describe("a clip that starts with the bowling arm already down", () => {
  it("still counts the rise that begins on the first frame", async () => {
    const { upswings } = await import("../src/engine/events");
    const lift = [-0.6, -0.3, 0.1, 0.6, 1.0, 0.7, 0.2, -0.3, -0.5, -0.5, -0.5, -0.5];
    const ups = upswings(lift, 0, lift.length - 1, 30);
    expect(ups.map((u) => [u[0], u[1]])).toEqual([[0, 4]]);
    // and one that starts a frame later is found as before
    expect(upswings([-0.4, ...lift], 0, lift.length, 30).map((u) => [u[0], u[1]])).toEqual([[1, 5]]);
  });
});
