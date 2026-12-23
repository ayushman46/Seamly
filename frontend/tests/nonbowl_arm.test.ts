import { describe, expect, it } from "vitest";
import { armImplausible, IMPL } from "../src/engine/pose2d";
import { LIMB, armsOnBackground, greyOf, hiddenByPicture, onSkeleton, patchUnlike, placeHidden, type Grey, type Witness } from "../src/engine/limbseen";
import { mendWristSpikes } from "../src/engine/events";

/**
 * A right-arm bowler seen from behind, 40 frames: trunk 100 px long, forearms 40 px. The right (bowling) arm is held
 * straight up; the left hangs by the left hip. `spoil` overwrites joints on some frames.
 */
function clip(spoil: (t: number, f: number[][], c: number[]) => void = () => {}, T = 40) {
  const kp: number[][][] = [], kc: number[][] = [];
  for (let t = 0; t < T; t++) {
    const f = Array.from({ length: 17 }, () => [200, 100]), c = new Array(17).fill(1);
    f[5] = [180, 100]; f[6] = [220, 100]; f[11] = [185, 200]; f[12] = [215, 200]; f[13] = [185, 270]; f[14] = [215, 270]; f[15] = [185, 340]; f[16] = [215, 340]; f[0] = [200, 70];
    f[7] = [170, 150]; f[9] = [172, 190];     // left arm down the left side
    f[8] = [228, 55]; f[10] = [230, 15];      // right arm straight up
    spoil(t, f, c);
    kp.push(f); kc.push(c);
  }
  return { kp, kc };
}
const on = (m: boolean[]) => m.map((v, t) => (v ? t : -1)).filter((v) => v >= 0);

describe("a non-bowling arm drawn where an arm cannot be", () => {
  it("flags a forearm far longer than the clip's own, inside the delivery only", () => {
    const { kp, kc } = clip((t, f) => { if (t === 5 || t === 22) f[9] = [172, 150 + 2.2 * 40]; });
    const r = armImplausible(kp, kc, 0, 15, 25, 35, 30);
    expect(r.fore).toBeCloseTo(40, 0);
    expect(on(r.long)).toEqual([22]);          // frame 5 is in the run-up: not judged
    expect(on(r.copy)).toEqual([]);
    expect(armImplausible(clip((t, f) => { if (t === 22) f[9] = [172, 150 + 1.5 * 40]; }).kp, kc, 0, 15, 25, 35, 30).long.some(Boolean)).toBe(false);
  });
  it("flags a wrist read onto the bowling arm between landing and release, when the model is the less sure of it", () => {
    const hit = (c: number, cb = 1) => (t: number, f: number[][], k: number[]) => { if (t === 10 || t === 20 || t === 30) { f[9] = [228, 20]; f[7] = [215, 55]; k[9] = c; k[10] = cb; } };
    const a = clip(hit(0.6));
    const r = armImplausible(a.kp, a.kc, 0, 15, 25, 35, 30);
    expect(on(r.copy)).toEqual([20]);          // 10: before landing (the gather); 30: after the release
    expect(on(r.long)).toEqual([]);
    expect(r.doubt[10] && r.doubt[20] && r.doubt[30]).toBe(true);   // none of the three is a frame to place the arm by
    const sure = clip(hit(0.9));               // the model is sure of this wrist: the hands may really be together
    expect(on(armImplausible(sure.kp, sure.kc, 0, 15, 25, 35, 30).copy)).toEqual([]);
    const surer = clip(hit(0.7, 0.5));         // surer of this wrist than of the bowling one, and nothing beside it flagged
    expect(on(armImplausible(surer.kp, surer.kc, 0, 15, 25, 35, 30).copy)).toEqual([]);
  });
  it("leaves this arm alone when it is the bowling forearm that is too long: that wrist is the copy", () => {
    const { kp, kc } = clip((t, f, k) => { if (t === 20) { f[10] = [172, 186]; k[9] = 0.6; } });   // bowling wrist drawn down on the left hand
    const r = armImplausible(kp, kc, 0, 15, 25, 35, 30);
    expect(on(r.copy)).toEqual([]); expect(on(r.long)).toEqual([]);
  });
  it("takes the frame beside a flagged one as the same misreading, even with the model the surer of it", () => {
    const { kp, kc } = clip((t, f, k) => {
      if (t === 20) { f[9] = [228, 20]; f[7] = [215, 55]; k[9] = 0.6; }
      if (t === 21) { f[9] = [229, 22]; f[7] = [215, 55]; k[9] = 0.75; k[10] = 0.6; }
    });
    expect(on(armImplausible(kp, kc, 0, 15, 25, 35, 30).copy)).toEqual([20, 21]);
    IMPL.beside = false;
    try { expect(on(armImplausible(kp, kc, 0, 15, 25, 35, 30).copy)).toEqual([20]); } finally { IMPL.beside = true; }
  });
  it("measures against the bowler's size at each frame: a bowler twice as large near the end has ordinary forearms", () => {
    // the whole figure doubles in size (about the shoulder line's middle) from frame 26 on, as from in front or zoomed
    const grow = (t: number, f: number[][]) => { if (t >= 26) for (const q of f) { q[0] = 200 + 2 * (q[0] - 200); q[1] = 100 + 2 * (q[1] - 100); } };
    const { kp, kc } = clip(grow, 60);
    const r = armImplausible(kp, kc, 0, 15, 40, 58, 30);
    expect(on(r.long)).toEqual([]);            // 80 px forearms on a 200 px trunk are no longer than 40 on 100
    IMPL.local = false;
    try { expect(armImplausible(kp, kc, 0, 15, 40, 58, 30).long.some(Boolean) || armImplausible(kp, kc, 0, 15, 40, 58, 30).fore > 60).toBe(true); } finally { IMPL.local = true; }
    // and a forearm really too long for the size he is there is still flagged
    const bad = clip((t, f) => { grow(t, f); if (t === 45) f[9] = [f[7][0], f[7][1] + 2.2 * 80]; }, 60);
    expect(on(armImplausible(bad.kp, bad.kc, 0, 15, 40, 58, 30).long)).toEqual([45]);
  });
  it("does nothing when switched off, and never moves a joint", () => {
    const { kp, kc } = clip((t, f) => { if (t === 22) f[9] = [172, 300]; }), before = JSON.stringify(kp);
    IMPL.on = false;
    try { expect(armImplausible(kp, kc, 0, 15, 25, 35, 30).long.some(Boolean)).toBe(false); } finally { IMPL.on = true; }
    armImplausible(kp, kc, 0, 15, 25, 35, 30);
    expect(JSON.stringify(kp)).toBe(before);
  });
});

describe("placing an arm that is not where it was drawn", () => {
  // the trunk leans over by 1 px a frame; the left arm swings from the hip (frame 10) up beside the chest (frame 16)
  const moving = () => clip((t, f) => {
    for (const j of [5, 6, 0, 8, 10]) f[j] = [f[j][0] + t, f[j][1]];
    const u = Math.max(0, Math.min(1, (t - 10) / 6));
    f[7] = [170 + t - 10 * u, 150 - 20 * u]; f[9] = [172 + t - 20 * u, 190 - 60 * u];
  }).kp;
  it("carries a short hidden stretch across from the frames either side, keeping its place on the body", () => {
    const truth = moving(), kp = moving();
    for (let t = 12; t <= 14; t++) { kp[t][7] = [300, 40]; kp[t][9] = [330, 10]; }
    const hid = kp.map((_, t) => t >= 12 && t <= 14);
    const how = placeHidden(kp, hid, () => false, 0, 30);
    expect(how.slice(11, 16)).toEqual([0, 1, 1, 1, 0]);
    for (let t = 12; t <= 14; t++) for (const j of [7, 9]) expect(Math.hypot(kp[t][j][0] - truth[t][j][0], kp[t][j][1] - truth[t][j][1])).toBeLessThan(4);
    expect(kp[13][8]).toEqual(truth[13][8]); expect(kp[13][10]).toEqual(truth[13][10]);   // the bowling arm is not touched
    expect(kp[11]).toEqual(truth[11]);
  });
  it("tucks instead when a frame beside the stretch is in doubt, when the stretch is long, or when it runs to the end", () => {
    const hipDist = (kp: number[][][], t: number) => Math.hypot(kp[t][9][0] - kp[t][11][0], kp[t][9][1] - kp[t][11][1]);
    const spoilt = (a: number, b: number) => { const kp = moving(); for (let t = a; t <= b; t++) { kp[t][7] = [150, 120]; kp[t][9] = [110, 90]; } return kp; };
    const k1 = spoilt(12, 14), doubt = k1.map((_, t) => t === 15);
    expect(placeHidden(k1, k1.map((_, t) => t >= 12 && t <= 14), () => false, 0, 30, doubt).slice(12, 15)).toEqual([2, 2, 2]);
    expect(k1[13][7]).toEqual([150, 120]);                 // the upper arm was not in question: the elbow stays
    expect(hipDist(k1, 13)).toBeLessThan(hipDist(spoilt(12, 14), 13));
    const k2 = spoilt(10, 25);                              // half a second: no straight carry
    expect(placeHidden(k2, k2.map((_, t) => t >= 10 && t <= 25), () => false, 0, 30)[18]).toBe(2);
    const k3 = spoilt(36, 39);
    expect(placeHidden(k3, k3.map((_, t) => t >= 36), () => false, 0, 30).slice(36)).toEqual([2, 2, 2, 2]);
  });
  it("hangs a tucked forearm no longer than the clip's forearm", () => {
    const kp = clip((t, f) => { if (t >= 10) { f[7] = [100, 60]; f[9] = [60, 30]; } }).kp;   // elbow far from the hip
    placeHidden(kp, kp.map((_, t) => t >= 10), () => false, 0, 30, null, 40);
    expect(Math.hypot(kp[20][9][0] - kp[20][7][0], kp[20][9][1] - kp[20][7][1])).toBeCloseTo(40, 3);
  });
  it("counts a single frame on background at 30 frames a second, and needs two at 60", () => {
    const kp = clip().kp, one = kp.map((_, t) => [0, t === 20 ? 1 : 0, 0, 0]), two = kp.map((_, t) => [0, t === 20 || t === 21 ? 1 : 0, 0, 0]);
    expect(on(hiddenByPicture(kp, one, 0, 30))).toEqual([20]);
    expect(on(hiddenByPicture(kp, one, 0, 60))).toEqual([]);
    expect(on(hiddenByPicture(kp, two, 0, 60))).toEqual([20, 21]);
    expect(on(hiddenByPicture(kp, two, 1, 60))).toEqual([]);   // the other arm's columns say nothing
  });
});

describe("the picture kept for the check", () => {
  const W = 60, H = 60;
  const flat = (r: number, g: number, b: number, bar?: [number, number, number]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = (y * W + x) * 4, c = bar && Math.abs(x - 30) <= 2 ? bar : [r, g, b]; d[q] = c[0]; d[q + 1] = c[1]; d[q + 2] = c[2]; d[q + 3] = 255; }
    return d;
  };
  it("is in colour: an arm as bright as the ground behind it, but another colour, is seen", () => {
    // a green of grey level 100 and a skin tone of the same grey level
    const ground = flat(60, 130, 20), arm = flat(60, 130, 20, [160, 80, 15]);
    const grey = (rgb: number[]) => (rgb[0] * 77 + rgb[1] * 150 + rgb[2] * 29) >> 8;
    expect(Math.abs(grey([60, 130, 20]) - grey([160, 80, 15]))).toBeLessThanOrEqual(2);
    const g0 = greyOf(ground, W, H, 0, 0, 1, false), g1 = greyOf(arm, W, H, 0, 0, 1, false);
    expect(g0.ch ?? 1).toBe(1);
    expect(patchUnlike(g1, g0, 30, 30, 30, 30)).toBeLessThan(LIMB.floor);            // grey cannot tell
    const c0 = greyOf(ground, W, H), c1 = greyOf(arm, W, H);
    expect(c0.ch).toBe(3); expect(c0.d.length).toBe(W * H * 3);
    expect(patchUnlike(c1, c0, 30, 30, 30, 30)).toBeGreaterThan(2 * LIMB.cap);       // colour can
    expect(patchUnlike(c0, c0, 30, 30, 30, 30)).toBe(0);
    expect(Number.isNaN(patchUnlike(c1, g0, 30, 30, 30, 30))).toBe(true);            // never a colour picture against a grey one
  });
  it("knows a point on the bowler's skeleton from one beside him", () => {
    const p = clip().kp[0];
    expect(onSkeleton(p, 200, 150, 1)).toBe(true);     // the middle of the trunk
    expect(onSkeleton(p, 172, 200, 1)).toBe(true);     // the hand, just past the wrist
    expect(onSkeleton(p, 200, 60, 1)).toBe(true);      // the head
    expect(onSkeleton(p, 110, 150, 1)).toBe(false);    // open ground a forearm's length to the side
  });
  // a textured ground; the bowler (a dark column where his trunk and legs are) stands in the same place in every frame,
  // and his box is wide enough to hold an arm stretched out to the left
  const GW = 320, G = 420;
  const scene = (seed: number, armAt: number[][] | null): Grey => {
    const d = new Uint8Array(GW * G); let r = seed;
    const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return (r / 0x7fffffff - 0.5) * 6; };
    for (let y = 0; y < G; y++) for (let x = 0; x < GW; x++) d[y * GW + x] = x > 175 && x < 225 && y > 60 ? 30 : Math.max(0, Math.min(255, 110 + 35 * Math.sin(x * 0.9) * Math.cos(y * 0.7) + 20 * Math.sin((x + y) * 0.23) + rnd()));
    if (armAt) for (let k = 0; k <= 80; k++) { const x = Math.round(armAt[0][0] + ((armAt[1][0] - armAt[0][0]) * k) / 80), y = Math.round(armAt[0][1] + ((armAt[1][1] - armAt[0][1]) * k) / 80); for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) d[(y + j) * GW + x + i] = 225; }
    return { w: GW, h: G, d, x0: 0, y0: 0, scale: 1 };
  };
  const I = [[1, 0, 0], [0, 1, 0]], T = 12;
  // in the frame under test (5) the left arm is drawn out to the side over the ground; in the others it hangs down
  const out = (f: number[][]) => { f[7] = [150, 110]; f[9] = [110, 120]; };
  const kp = clip((t, f) => { if (t === 5) out(f); }, T).kp, box = [100, 60, 235, 345], boxes = kp.map(() => box), motions = kp.map(() => I);
  const witnesses: Witness[] = kp.map((_, t) => ({ g: scene(10 + t, null), box, frame: t }));
  const crops = (g: Grey) => kp.map((_, t) => (t === 5 ? g : null));
  it("lets frames where the arm was elsewhere witness the ground beside a bowler who has not moved", () => {
    const there = scene(99, [kp[5][7], kp[5][9]]), absent = scene(98, null);
    // by the box (as before) nothing beside the bowler can be witnessed: every witness frame has him there
    LIMB.skeleton = false;
    try { expect(armsOnBackground(kp, crops(absent), witnesses, motions, boxes)[5][1]).toBe(-1); } finally { LIMB.skeleton = true; }
    expect(armsOnBackground(kp, crops(absent), witnesses, motions, boxes, kp)[5][1]).toBeGreaterThanOrEqual(LIMB.gone);
    expect(armsOnBackground(kp, crops(there), witnesses, motions, boxes, kp)[5][1]).toBeLessThan(0.3);
  });
  it("does not measure a limb that ends at the side of the picture", () => {
    const absent = scene(98, null);
    const row = armsOnBackground(kp, crops(absent), witnesses, motions, boxes, kp, 3800)[5];   // the wrist at x 110 is within 3% of a 3800 px picture's edge
    expect(row[1]).toBe(-1);
    expect(armsOnBackground(kp, crops(absent), witnesses, motions, boxes, kp, 2000)[5][1]).toBeGreaterThanOrEqual(LIMB.gone);
  });
});

describe("a wrist up and down on successive frames", () => {
  const arm = (ups: number[]) => clip((t, f) => { if (ups.includes(t)) { f[7] = [170, 50]; f[9] = [172, 10]; } }).kp;
  it("is mended when it is one frame, and left as read when it alternates", () => {
    const one = arm([20]);
    const [m1, at1] = mendWristSpikes(one, 25);
    expect(at1).toEqual([20]); expect(m1[20][9][1]).toBeCloseTo(190, 3);
    const alt = arm([20, 22]);            // up, down, up: three spikes in a row, and no saying which reading is true
    const [m3, at3] = mendWristSpikes(alt, 25);
    expect(at3).toEqual([]); expect(m3).toBe(alt);
  });
});
