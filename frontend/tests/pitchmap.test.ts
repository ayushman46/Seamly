import { describe, it, expect } from "vitest";
import { summarise, lineKey, days, mapWords, ON_STUMPS, type MapBall } from "../src/lib/pitchmap";

const ball = (id: string, length: number | null, line: number | null, kmh = 120, hitting: MapBall["hitting"] = null, created = 1_700_000_000): MapBall =>
  ({ id, created, kmh, kmhSigma: 2, length, line, hitting, swing: 0, deviation: null });

describe("pitch map", () => {
  it("names the side of the wicket for either batter", () => {
    expect(lineKey(0)).toBe("stumps");
    expect(lineKey(ON_STUMPS - 0.01)).toBe("stumps");
    expect(lineKey(-0.4)).toBe("off");
    expect(lineKey(0.4)).toBe("leg");
    expect(lineKey(-0.4, "left")).toBe("leg");
    expect(lineKey(0.4, "left")).toBe("off");
  });
  it("counts lengths and lines, and every pitched ball falls in exactly one band", () => {
    const bs = [ball("a", 1.5, 0), ball("b", 6.5, -0.4, 130, "missing"), ball("c", 7.9, 0.05, 110, "hitting"), ball("d", 16, 0.5), ball("e", -0.2, 0), ball("f", null, null, 125)];
    const s = summarise(bs)!;
    expect(s.balls).toBe(6); expect(s.pitched).toBe(5);
    expect(s.bands.reduce((n, b) => n + b.n, 0)).toBe(5);
    expect(s.bands.find((b) => b.name === "Good length")!.n).toBe(2);
    expect(s.bands.find((b) => b.name === "Yorker")!.n).toBe(2);   // a full toss past the stumps counts with the yorkers
    expect(s.bands.find((b) => b.name === "Short")!.n).toBe(1);
    expect(s.lines.map((l) => l.n)).toEqual([1, 3, 1]);
    expect(s.called).toBe(2); expect(s.hitting).toBe(1);
    expect(s.kmh.best).toBe(130); expect(s.kmh.slowest).toBe(110);
    expect(s.favourite).toBeTruthy();
  });
  it("says nothing about grouping from fewer than three balls", () => {
    const s = summarise([ball("a", 6, 0), ball("b", 7, 0)])!;
    expect(s.group).toBeNull(); expect(mapWords(s)).toBeNull();
    expect(summarise([])).toBeNull();
  });
  it("measures the grouping and puts it in words", () => {
    const s = summarise([ball("a", 6, 0), ball("b", 7, 0.1), ball("c", 8, -0.1)])!;
    expect(s.group!.length).toBeCloseTo(1, 5); expect(s.group!.line).toBeCloseTo(0.1, 5);
    expect(mapWords(s)).toMatch(/2 of 3 pitched on a good length/);
  });
  it("groups balls by the day they were bowled, newest first", () => {
    const d = days([ball("a", 6, 0, 120, null, 1_700_000_000), ball("b", 6, 0, 120, null, 1_700_000_100), ball("c", 6, 0, 120, null, 1_700_400_000)]);
    expect(d.length).toBe(2); expect(d[0].n).toBe(1); expect(d[1].n).toBe(2);
  });
});
