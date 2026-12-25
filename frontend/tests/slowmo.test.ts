import { describe, expect, it } from "vitest";
import { looksSlow, wristRise } from "../src/lib/slowmo";

// torso 100 px; the right wrist climbs 3 torso lengths over `sec` seconds, ending at release
function clip(sec: number, fps = 50, br = 60) {
  const kp: number[][][] = [], kc: number[][] = [];
  for (let t = 0; t < br + 20; t++) {
    const f = Array.from({ length: 17 }, () => [100, 300]);
    f[5] = [90, 200]; f[6] = [110, 200];
    const u = Math.min(1, Math.max(0, 1 - (br - t) / (sec * fps)));
    f[10] = [120, 350 - 300 * u];
    kp.push(f); kc.push(Array(17).fill(0.9));
  }
  return { kp, kc, br, fps };
}

describe("slow motion left at normal speed", () => {
  it("measures the rise in torso lengths a second", () => {
    const c = clip(0.2);
    expect(wristRise(c.kp, c.kc, c.br, c.fps).rise).toBeCloseTo(15, 5);
  });
  it("says nothing at real speed, and notices the same action slowed four times", () => {
    const a = clip(0.2), b = clip(0.8);
    expect(looksSlow(a.kp, a.kc, a.br, a.fps, 1)).toBe(false);
    expect(looksSlow(b.kp, b.kc, b.br, b.fps, 1)).toBe(true);
  });
  it("says nothing once the clip speed is set", () => {
    const b = clip(0.8);
    expect(looksSlow(b.kp, b.kc, b.br, b.fps, 4)).toBe(false);
  });
  it("says nothing when too little of the rise is seen", () => {
    const b = clip(0.8), s = clip(0.8, 50, 12);
    expect(looksSlow(s.kp, s.kc, s.br, s.fps, 1)).toBe(false);
    for (let t = 35; t < 50; t++) b.kc[t][9] = b.kc[t][10] = 0.1;
    expect(looksSlow(b.kp, b.kc, b.br, b.fps, 1)).toBe(false);
    b.kc.forEach((q) => { q[11] = 0; });
    expect(looksSlow(b.kp, b.kc, b.br, b.fps, 1)).toBe(false);
  });
});
