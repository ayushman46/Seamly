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
