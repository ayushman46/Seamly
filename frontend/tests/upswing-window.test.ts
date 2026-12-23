import { describe, expect, it } from "vitest";
import { bestUpswing, upswings } from "../src/engine/events";

// A wrist's height above its shoulder, in arm lengths, at 30 frames a second: down at the hip, up and over, down again.
const LIFT = [-0.9, -0.9, -1.0, -1.4, -1.4, -1.1, -0.56, 0.12, 0.64, 1.13, 1.3, 0.74, -0.67, -0.89, -1.2, -0.9, -0.9, -0.9];
/** A stick figure, standing, whose right wrist follows LIFT (the picture's y grows downwards). */
const figure = (lift: number[], leftWristOnRight = -1) => lift.map((v, t) => {
  const p: number[][] = Array.from({ length: 17 }, () => [100, 100, 0]);
  p[5] = [90, 100, 0]; p[6] = [110, 100, 0]; p[11] = [92, 160, 0]; p[12] = [108, 160, 0];
  p[8] = [110, 100 - 20 * v / 2, 0]; p[10] = [110, 100 - 40 * v, 0];   // right arm, 40 px long, straight up or down
  p[7] = [90, 120, 0]; p[9] = t === leftWristOnRight ? [p[10][0] + 1, p[10][1], 0] : [90, 140, 0];
  return p;
});
const KC = (n: number) => Array.from({ length: n }, () => new Array<number>(17).fill(0.9));

describe("the arm's up-and-over and the window it is looked for in", () => {
  it("counts a swing that tops out inside the window though its rise began before it", () => {
    // the rise starts at frame 4, the top is frame 10; a window opening at frame 6 used to lose it
    expect(upswings(LIFT, 6, LIFT.length, 30).some(([, th]) => th === 10)).toBe(true);
    const [v, at] = bestUpswing(figure(LIFT), KC(LIFT.length), 6, 8, 10, 6, LIFT.length, 30);
    expect(at).toBe(10); expect(v).toBeGreaterThan(3.5);
  });
  it("leaves out a swing that tops out before the window opens", () => {
    expect(upswings(LIFT, 12, LIFT.length, 30)).toEqual([]);
  });
  it("halves a top where the two wrists are read in the same place", () => {
    const kp = figure(LIFT), kc = KC(LIFT.length);
    const [plain] = bestUpswing(kp, kc, 6, 8, 10, 0, LIFT.length, 30);
    const [twice] = bestUpswing(figure(LIFT, 10), kc, 6, 8, 10, 0, LIFT.length, 30);
    expect(twice).toBeCloseTo(plain / 2, 5);
  });
});
