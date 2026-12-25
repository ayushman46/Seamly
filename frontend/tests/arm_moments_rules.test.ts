/** The bowling-arm and key-moment rules added 2026-12-25: what each one is for, on made-up joints small enough to read.
 *  The real clips they were measured on are in the private accuracy loop. */
import { describe, expect, it } from "vitest";
import { ARM_RULES, EVENT_RULES, armInDoubt, bestUpswing, decideBowlingArm, detectEvents, mirrorForUser } from "../src/engine/events";
import { sideForArm } from "../src/engine/types";

const FPS = 30;
/** A standing figure, 17 COCO keypoints; wrist heights (arm lengths above the shoulder) set per arm. */
function figure(liftR: number, liftL: number): number[][] {
  const p = Array.from({ length: 17 }, () => [100, 100]);
  p[5] = [80, 100]; p[6] = [120, 100]; p[11] = [90, 180]; p[12] = [110, 180];
  p[13] = [90, 230]; p[14] = [110, 230]; p[15] = [90, 280]; p[16] = [110, 280];
  for (const [sh, el, wr, l] of [[6, 8, 10, liftR], [5, 7, 9, liftL]] as const) {
    const a = Math.asin(Math.max(-1, Math.min(1, l))), dx = (sh === 6 ? 1 : -1) * Math.cos(a), dy = -Math.sin(a);
    p[el] = [p[sh][0] + 30 * dx, p[sh][1] + 30 * dy]; p[wr] = [p[sh][0] + 60 * dx, p[sh][1] + 60 * dy];
  }
  return p;
}
const ones = (T: number, v = 1) => Array.from({ length: T }, () => new Array(17).fill(v));
const P0 = (T: number) => Array.from({ length: T }, () => Array.from({ length: 17 }, () => [0, 0, 0]));
const over = (t: number, top: number, w = 4, peak = 0.95) => Math.max(-0.95, peak - (peak + 0.95) * Math.abs(t - top) / w);
const swap = <R extends object, T>(rules: R, r: Partial<R>, f: () => T): T => { const was = { ...rules }; Object.assign(rules, r); try { return f(); } finally { Object.assign(rules, was); } };

describe("the top of the arm's swing", () => {
  // a figure whose right wrist is `lift` arm lengths above the shoulder, straight up or down
  const pose = (lift: number) => { const p = figure(0, -0.9); p[8] = [120, 100 - 30 * lift]; p[10] = [120, 100 - 60 * lift]; return p; };
  const run = (l: number[]) => bestUpswing(l.map(pose), ones(l.length), 6, 8, 10, 0, l.length, FPS);
  const lead = [0, -0.1, -0.2, -0.3, -0.9, -1, -0.8, -0.4, 0.2, 0.7];
  it("is not moved by a wrist that bounces below the shoulder after the release", () => {
    const [v, at] = run([...lead, 1, -1, -0.45, -0.9, -0.9, -0.9]);
    expect(at).toBe(10); expect(v).toBeGreaterThan(3);
    expect(swap(ARM_RULES, { backUp: false }, () => run([...lead, 1, -1, -0.45, -0.9, -0.9, -0.9])[1])).toBe(12);
  });
  it("is still where a wrist misread for a frame is last up", () => {
    expect(run([...lead, 1, 0.3, 0.95, 0, -0.9, -0.9])[1]).toBe(12);
  });
});

describe("the bowling arm", () => {
  it("swinging up again while the bowler is bent over in the follow-through does not count against it", () => {
    const T = 60, kp = Array.from({ length: T }, (_, t) => {
      const p = figure(Math.max(over(t, 24), over(t, 40)), -0.9);
      if (t > 32) for (const j of [11, 12]) p[j][0] -= 121;   // the trunk at 0.55 of upright
      return p;
    });
    const run = () => decideBowlingArm(kp, ones(T), P0(T), FPS, "right", [16, 30], true);
    const [arm, conf, votes] = run();
    expect([arm, votes.came_back]).toEqual(["right", undefined]); expect(conf).toBeGreaterThanOrEqual(0.75);
    expect(swap(ARM_RULES, { againUpright: 0.5 }, run)[2].came_back).toBe(-1);
  });
  const own = (arm: "left" | "right", conf: number, clearTop: boolean, v: number, top = v) =>
    [arm, conf, { speed_2d: v, fast_high_2d: v, over_top: top }, clearTop, null] as ReturnType<typeof decideBowlingArm>;
  it("given by the user mirrors left and right only against a sure decision for the other arm", () => {
    expect(mirrorForUser("right", own("left", 0.9, false, -1))).toBe(true);
    expect(mirrorForUser("left", own("right", 0.75, true, 1))).toBe(true);
    // the app's own answer is the arm the user confirms, though the speed cues lean the other way
    expect(mirrorForUser("right", own("right", 0.75, true, -1, 1))).toBe(false);
    // a coin toss is no ground for calling the labels wrong
    expect(mirrorForUser("right", own("left", 0.06, false, -1))).toBe(false);
    swap(ARM_RULES, { mirrorSure: false }, () => {
      expect(mirrorForUser("right", own("right", 0.75, true, -1, 1))).toBe(true);
      expect(mirrorForUser("right", own("left", 0.06, false, -1))).toBe(true);
    });
  });
  it("is in doubt under 0.5, and at 0.5 too when not filmed from the side", () => {
    expect([armInDoubt(0.49, "side_on"), armInDoubt(0.5, "side_on"), armInDoubt(0.5, "behind"), armInDoubt(0.51, "behind")]).toEqual([true, false, true, false]);
  });
});

describe("the key moments", () => {
  const T = 60;
  const run = (kp: number[][][], kc = ones(kp.length), fixed: { br?: number } | null = null, firstStop = true) => detectEvents(kp, kc, kp, P0(kp.length), sideForArm("right"), [0, -1, 0], [0, 0, 1], FPS,
    new Array(kp.length).fill(180), [20, 36], 28, fixed, true, firstStop);
  const swing = () => Array.from({ length: T }, (_, t) => figure(over(t, 28), -0.9));
  it("a front foot that stopped and stayed still landed when it stopped", () => {
    // the front (left) ankle swings forward at 5 body heights a second and stops dead at 21, 0.23 s before the release (the smoothed
    // speed is down two frames later); at 24 to 30 frames a second the same stop is read again at 25
    const kp = swing(); kp.forEach((f, t) => { f[15] = [90 - 30 * Math.max(0, 21 - t), 280 - 3 * Math.max(0, 23 - t)]; });
    expect(run(kp).ffc).toBe(23);
    // filmed from behind, or with the foot not coming down into it, a stop that early may be the leg hanging in the air
    expect(run(kp, undefined, null, false).ffc).toBe(25);
    const hung = swing(); hung.forEach((f, t) => { f[15] = [90 - 30 * Math.max(0, 21 - t), 280]; });
    expect(run(hung).ffc).toBe(25);
    expect(swap(EVENT_RULES, { sameStop: false }, () => run(kp).ffc)).toBe(25);
  });
  it("a release with both wrists read on the same spot is not a sure one, unless the user placed it", () => {
    const kp = swing(); kp[28][9] = [kp[28][10][0] + 10, kp[28][10][1] + 10];
    const e = run(kp), clean = run(swing());
    expect([e.br, e.confidence.br, e.oneArm]).toEqual([28, 0.3, true]);
    expect(clean.confidence.br!).toBeGreaterThan(0.8); expect(clean.oneArm).toBe(false);
    expect(run(kp, undefined, { br: 28 }).confidence.br).toBe(1);
  });
  it("a follow-through step with the foot out of sight is left out", () => {
    const kc = ones(T); for (let t = 32; t < T; t++) kc[t][16] = 0.1;   // the back ankle after the release
    expect(run(swing()).ft).toBe(43); expect(run(swing(), kc).ft).toBeNull();
    expect(swap(EVENT_RULES, { ftSeen: false }, () => run(swing(), kc).ft)).toBe(43);
  });
});
