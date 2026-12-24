/** The pose crop and its second look (used by engine/detector.ts, kept in engine/tracking.ts), on made-up boxes and joints. No model is run. */
import { describe, expect, it } from "vitest";


import { CROP2, cropRect, grownCrop, keepSecondLook } from "../src/engine/tracking";

/** 17 joints in the middle of a crop, then the named ones moved. */
function joints(rect: number[], moved: Record<number, number[]>): number[][] {
  const k = Array.from({ length: 17 }, () => [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2]);
  for (const [j, p] of Object.entries(moved)) k[Number(j)] = p;
  return k;
}

describe("pose crop", () => {
  it("is the box grown by a quarter about its centre, made 3:4", () => {
    const [x, y, w, h] = cropRect([400, 200, 500, 500]);   // 100 x 300: height rules
    expect(h).toBeCloseTo(375, 9);
    expect(w).toBeCloseTo(281.25, 9);
    expect(x + w / 2).toBeCloseTo(450, 9);
    expect(y + h / 2).toBeCloseTo(350, 9);
    const wide = cropRect([100, 100, 500, 300]);            // 400 x 200: width rules
    expect(wide[2]).toBeCloseTo(500, 9);
    expect(wide[3]).toBeCloseTo(500 / 0.75, 9);
  });
});

describe("second look when an arm joint is at the crop's edge", () => {
  const rect = cropRect([400, 200, 500, 500]);   // [309.375, 162.5, 281.25, 375] in a 1280 x 720 picture
  const W = 1280, H = 720;

  it("is on, with the measured settings", () => {
    expect(CROP2).toEqual({ on: true, edge: 0.06, grow: 0.30 });
  });

  it("does nothing when elbows and wrists are well inside the crop", () => {
    expect(grownCrop(joints(rect, { 10: [450, 162.5 + 0.07 * 375] }), rect, W, H)).toBeNull();
  });

  it("does nothing for a joint that is not an elbow or wrist", () => {
    expect(grownCrop(joints(rect, { 0: [450, 163], 16: [450, 537] }), rect, W, H)).toBeNull();
  });

  it("grows the crop upward by 30% for a wrist at the top edge, and stays 3:4", () => {
    const g = grownCrop(joints(rect, { 10: [450, 165] }), rect, W, H)!;
    expect(g.joints).toEqual([10]);
    const [x, y, w, h] = g.rect;
    expect(h).toBeCloseTo(375 * 1.3, 9);
    expect(w / h).toBeCloseTo(0.75, 9);
    expect(y).toBeCloseTo(162.5 - 0.3 * 375, 9);          // all of the growth is above
    expect(y + h).toBeCloseTo(162.5 + 375, 9);
    expect(x + w / 2).toBeCloseTo(450, 9);                // still centred on the person sideways
  });

  it("grows sideways for an elbow at a side edge, keeping the old crop inside the new one", () => {
    const g = grownCrop(joints(rect, { 7: [311, 350] }), rect, W, H)!;
    expect(g.joints).toEqual([7]);
    const [x, y, w, h] = g.rect;
    expect(w / h).toBeCloseTo(0.75, 9);
    expect(x).toBeCloseTo(309.375 - 0.3 * 281.25, 9);
    expect(x + w).toBeCloseTo(309.375 + 281.25, 9);
    expect(y).toBeLessThan(162.5);
    expect(y + h).toBeGreaterThan(162.5 + 375);
  });

  it("does not fire at a side of the crop that is already outside the picture", () => {
    // the same person at the top of the picture: the crop's top is above row 0, and no crop can show more
    const top = cropRect([400, 10, 500, 310]);
    expect(top[1]).toBeLessThan(0);
    expect(grownCrop(joints(top, { 10: [450, 1] }), top, W, H)).toBeNull();
    const right = cropRect([1150, 200, 1250, 500]);
    expect(right[0] + right[2]).toBeGreaterThan(W);
    expect(grownCrop(joints(right, { 9: [1279, 350] }), right, W, H)).toBeNull();
  });

  it("names every arm joint at an edge and grows each such side once", () => {
    const g = grownCrop(joints(rect, { 8: [450, 170], 10: [452, 164], 9: [589, 350] }), rect, W, H)!;
    expect(g.joints).toEqual([8, 9, 10]);
    expect(g.rect[1]).toBeLessThan(162.5 - 0.29 * 375);
    expect(g.rect[0] + g.rect[2]).toBeGreaterThan(309.375 + 281.25 + 0.29 * 281.25);
  });

  it("follows the switch's settings", () => {
    const was = { ...CROP2 };
    try {
      CROP2.edge = 0.1;
      expect(grownCrop(joints(rect, { 10: [450, 162.5 + 0.07 * 375] }), rect, W, H)).not.toBeNull();
    } finally { Object.assign(CROP2, was); }
  });
});

describe("the second answer is kept only if the edge arm's wrist is no less sure", () => {
  const kc = (over: Record<number, number>) => { const c = new Array(17).fill(0.8); for (const [j, v] of Object.entries(over)) c[Number(j)] = v; return c; };

  it("keeps it when the wrist at the edge became surer, or stayed as sure", () => {
    expect(keepSecondLook(kc({ 10: 0.69 }), kc({ 10: 0.96 }), [10])).toBe(true);
    expect(keepSecondLook(kc({ 10: 0.9 }), kc({ 10: 0.9 }), [10])).toBe(true);
  });

  it("drops it when that wrist became less sure, whatever the other joints did", () => {
    expect(keepSecondLook(kc({ 10: 0.82, 9: 0.3 }), kc({ 10: 0.57, 9: 0.99 }), [10])).toBe(false);
  });

  it("judges an elbow at the edge by the same arm's wrist", () => {
    expect(keepSecondLook(kc({ 7: 0.9, 9: 0.5 }), kc({ 7: 0.6, 9: 0.7 }), [7])).toBe(true);
    expect(keepSecondLook(kc({ 8: 0.5, 10: 0.7 }), kc({ 8: 0.9, 10: 0.6 }), [8])).toBe(false);
  });

  it("needs both wrists to hold when both arms were at the edge", () => {
    expect(keepSecondLook(kc({ 9: 0.5, 10: 0.5 }), kc({ 9: 0.6, 10: 0.4 }), [9, 10])).toBe(false);
    expect(keepSecondLook(kc({ 9: 0.5, 10: 0.5 }), kc({ 9: 0.6, 10: 0.5 }), [9, 10])).toBe(true);
  });
});
