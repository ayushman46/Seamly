import { describe, expect, it } from "vitest";
import { LIMB, armsOnBackground, backgroundLevel, cumulative, mapPoint, patchUnlike, tuckHidden, type Grey, type Witness } from "../src/engine/limbseen";

const W = 200, H = 200;
/** A textured background (netting-like), shifted by (sx, sy), with noise; optionally a bright bar from a to b. */
function picture(sx: number, sy: number, seed: number, bar?: [number[], number[]], body?: number[]): Grey {
  const d = new Uint8Array(W * H);
  let r = seed;
  const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return (r / 0x7fffffff - 0.5) * 6; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x - sx, v = y - sy;
    d[y * W + x] = Math.max(0, Math.min(255, 110 + 35 * Math.sin(u * 0.9) * Math.cos(v * 0.7) + 20 * Math.sin((u + v) * 0.23) + rnd()));
  }
  const fill = (x0: number, y0: number, x1: number, y1: number, val: number) => { for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) d[y * W + x] = val; };
  if (body) fill(body[0], body[1], body[2], body[3], 30);
  if (bar) for (let k = 0; k <= 60; k++) { const x = bar[0][0] + ((bar[1][0] - bar[0][0]) * k) / 60, y = bar[0][1] + ((bar[1][1] - bar[0][1]) * k) / 60; fill(Math.round(x) - 2, Math.round(y) - 2, Math.round(x) + 3, Math.round(y) + 3, 225); }
  return { w: W, h: H, d, x0: 0, y0: 0, scale: 1 };
}
const I = [[1, 0, 0], [0, 1, 0]];
/** A figure standing at x (a dark body box), its left arm from the shoulder out to the side, its right arm down. */
function pose(x: number) {
  const p: number[][] = Array.from({ length: 17 }, () => [x, 100]);
  p[5] = [x - 8, 80]; p[6] = [x + 8, 80]; p[11] = [x - 7, 120]; p[12] = [x + 7, 120];
  p[7] = [x - 22, 92]; p[9] = [x - 40, 104];   // left arm: out over the background
  p[8] = [x + 9, 100]; p[10] = [x + 8, 118];   // right arm: down the body
  return p;
}
const boxAt = (x: number) => [x - 12, 60, x + 12, 150];

describe("checking a drawn limb against the picture", () => {
  it("finds the same spot within a few pixels of where it should be", () => {
    const a = picture(0, 0, 1), b = picture(2, -1, 2);
    expect(patchUnlike(a, b, 100, 100, 100, 100)).toBeLessThan(8);
    expect(patchUnlike(picture(0, 0, 1, [[90, 90], [110, 110]]), b, 100, 100, 100, 100)).toBeGreaterThan(40);
  });
  it("maps a point through the camera's motion and back", () => {
    const Hc = cumulative([I, [[1, 0, 3], [0, 1, -2]], [[1, 0, 1], [0, 1, 1]]]);
    expect(mapPoint(Hc, 0, 2, 10, 10)).toEqual([14, 9]);
    const [x, y] = mapPoint(Hc, 2, 0, 14, 9);
    expect(x).toBeCloseTo(10, 6); expect(y).toBeCloseTo(10, 6);
  });
  // the bowler walks across the picture; the witnesses are frames where he is somewhere else
  const xs = [30, 45, 60, 75, 90, 105, 120, 135, 150, 165], T = xs.length;
  const motions = xs.map(() => I), kp = xs.map(pose), boxes = xs.map(boxAt);
  const witnesses: Witness[] = xs.map((x, t) => ({ g: picture(t % 3 - 1, (t * 7) % 3 - 1, 10 + t, undefined, boxAt(x)), box: boxAt(x), frame: t }));
  it("says an arm that is in the picture is there, and one that is not is background", () => {
    const t = 5, there = picture(0, 0, 99, [kp[t][7], kp[t][9]], boxAt(xs[t])), absent = picture(0, 0, 98, undefined, boxAt(xs[t]));
    const Hc = cumulative(motions);
    expect(backgroundLevel(absent, t, witnesses, Hc, boxes[t])).toBeLessThan(LIMB.cap);
    const crops = (g: Grey) => xs.map((_, q) => (q === t ? g : null));
    const seen = armsOnBackground(kp, crops(there), witnesses, motions, boxes)[t], gone = armsOnBackground(kp, crops(absent), witnesses, motions, boxes)[t];
    expect(seen[1]).toBeLessThan(0.3);            // left forearm drawn and really there
    expect(gone[1]).toBeGreaterThanOrEqual(LIMB.gone);   // drawn, but only background is in the picture
    expect(armsOnBackground(kp, crops(there), witnesses, motions, boxes)[0]).toEqual([-1, -1, -1, -1]);   // no picture kept for that frame
    expect(T).toBe(10);
  });
  it("tucks a hidden arm to the hip, leaves a seen one, and ignores a one-frame blip", () => {
    const fps = 30, base = () => xs.map(pose);
    const shares = xs.map((_, t) => [0, t >= 3 && t <= 7 ? 1 : 0, 0, 0]);
    const k = base(), hid = tuckHidden(k, shares, 0, fps);
    expect(hid.map((v) => (v ? 1 : 0)).join("")).toBe("0001111100");
    const t = 5, hip = k[t][11], wr = k[t][9], el = k[t][7];
    expect(el).toEqual(pose(xs[t])[7]);                                   // the upper arm was seen: the elbow stays
    expect(Math.hypot(wr[0] - hip[0], wr[1] - hip[1])).toBeLessThan(Math.hypot(pose(xs[t])[9][0] - hip[0], pose(xs[t])[9][1] - hip[1]) * 0.6);
    expect(k[1]).toEqual(pose(xs[1]));
    expect(k[t][10]).toEqual(pose(xs[t])[10]);                            // the other arm is not touched
    // (one frame is a blip at 50 frames a second and over; at 30 it is 0.033 s and counts)
    const k2 = base(), blip = tuckHidden(k2, xs.map((_, q) => [0, q === 4 ? 1 : 0, 0, 0]), 0, 60);
    expect(blip.some(Boolean)).toBe(false); expect(k2[4]).toEqual(pose(xs[4]));
    const k3 = base(); tuckHidden(k3, xs.map(() => [1, 1, 0, 0]), 0, fps);
    expect(Math.hypot(k3[5][9][0] - k3[5][11][0], k3[5][9][1] - k3[5][11][1])).toBeLessThan(1e-6);   // upper arm gone too: the hand at the hip
  });
});
