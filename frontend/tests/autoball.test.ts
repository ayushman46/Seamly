import { describe, expect, it, vi } from "vitest";
vi.mock("../src/api", () => ({ api: {}, MODE: "browser" }));
vi.mock("../src/engine/video", () => ({ FrameSource: {} }));
import { keepable } from "../src/lib/autoball";

describe("a ball kept with nobody checking", () => {
  const tr = (used: number, rmsPx: number, value: number, sigma: number) => ({ used, rmsPx, release: { kmh: { value, sigma } } });
  it("needs enough sightings, a tight fit, a believable speed and a small doubt", () => {
    expect(keepable(tr(12, 1.2, 128, 4), 1280)).toBe(true);
    expect(keepable(tr(5, 1.2, 128, 4), 1280)).toBe(false);
    expect(keepable(tr(12, 3.4, 128, 4), 1280)).toBe(false);
    expect(keepable(tr(12, 3.0, 128, 4), 1920)).toBe(true);    // a larger picture allows more pixels
    expect(keepable(tr(12, 1.2, 190, 4), 1280)).toBe(false);
    expect(keepable(tr(12, 1.2, 100, 20), 1280)).toBe(false);
  });
});

import { edgeDiff, linedUp } from "../src/lib/autoball";
describe("borrowing a pitch from another video", () => {
  const usual = { s: 1, dx: 0, dy: 0, matched: 100 };
  it("takes a picture that has not moved", () => {
    expect(linedUp({ s: 1, dx: 1, dy: -1, matched: 90 }, usual, 1920, 1080)).toBe(true);
  });
  it("refuses a slide, a zoom that only shows at the far corner, and a poor match", () => {
    expect(linedUp({ s: 1, dx: 9, dy: 0, matched: 90 }, usual, 1920, 1080)).toBe(false);
    expect(linedUp({ s: 1.008, dx: -3, dy: -3, matched: 90 }, usual, 1920, 1080)).toBe(false);
    expect(linedUp({ s: 1, dx: 0, dy: 0, matched: 40 }, usual, 1920, 1080)).toBe(false);
    expect(linedUp({ s: 1, dx: 0, dy: 0, matched: 0 }, { ...usual, matched: 0 }, 1920, 1080)).toBe(false);
  });
  it("tells a picture that agrees along its edges from one that has been moved", () => {
    const w = 80, h = 60, pic = (off: number) => { const d = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = (Math.floor((x + off) / 10) % 2 ? 200 : 40) + (y % 7); return { w, h, d }; };
    const a = pic(0);
    expect(edgeDiff(a, pic(0))).toBe(0);
    expect(edgeDiff(a, pic(5))).toBeGreaterThan(100);
  });
});
