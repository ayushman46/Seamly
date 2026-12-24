import { describe, it, expect } from "vitest";
import { summarise, lineKey, days, mapWords, ON_STUMPS, type MapBall, movement } from "../src/lib/pitchmap";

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

import { mapCardText } from "../src/lib/mapCard";
import { summarise as sum2 } from "../src/lib/pitchmap";
describe("the pitch map image's words", () => {
  const ball = (id: string, kmh: number, length: number, line: number, hitting: "hitting" | "missing" | null) =>
    ({ id, created: 1_700_000_000, kmh, kmhSigma: 3, length, line, hitting, swing: 0, deviation: 0 });
  it("names the bowler, counts the balls and the stumps, and leaves the name out when asked", () => {
    const s = sum2([ball("a", 120, 6.5, 0, "hitting"), ball("b", 126, 7.2, -0.4, "missing")], "right")!;
    const t = mapCardText(s, { name: "Asha", when: "10 Dec", batter: "right" });
    expect(t.title).toBe("Asha's pitch map");
    expect(t.sub).toBe("2 balls tracked · 10 Dec · to a right-hander");
    expect(t.average).toBe(123);
    expect(t.fastest).toBe(126);
    expect(t.stumps).toBe("1 of 2 would have hit the stumps");
    expect(mapCardText(s, { name: null, when: null, batter: "left" }).title).toBe("Pitch map");
  });
  it("gives no fastest for a single ball and no stumps line when none was called", () => {
    const s = sum2([ball("a", 118, 6.5, 0, null)], "right")!;
    const t = mapCardText(s, { batter: "right" });
    expect(t.fastest).toBeNull();
    expect(t.stumps).toBeNull();
    expect(t.sub).toBe("1 ball tracked · to a right-hander");
  });
});

import { releaseSummary, releaseWords } from "../src/lib/pitchmap";
describe("where the hand lets go", () => {
  const rb = (id: string, release: [number, number] | null) => ({ id, created: 1, kmh: 120, kmhSigma: 3, length: 6, line: 0, hitting: null, swing: 0, deviation: 0, release });
  it("is nothing without a release, and one place for one ball", () => {
    expect(releaseSummary([rb("a", null)])).toBeNull();
    const s = releaseSummary([rb("a", [-0.43, 1.91])])!;
    expect(s.n).toBe(1);
    expect(s.sdX).toBeNull();
    expect(releaseWords(s)).toBe("Let go 1.91 m up, 43 cm to the left of middle stump (from behind the bowler).");
  });
  it("says how far it wanders from three balls on", () => {
    const s = releaseSummary([rb("a", [-0.40, 2.00]), rb("b", [-0.44, 2.04]), rb("c", [-0.42, 1.96]), rb("d", null)])!;
    expect(s.n).toBe(3);
    expect(s.x).toBeCloseTo(-0.42, 6);
    expect(s.sdX).toBeCloseTo(0.02, 6);
    expect(s.sdHeight).toBeCloseTo(0.04, 6);
    expect(releaseWords(s)).toBe("Let go 2.00 m up, 42 cm to the left of middle stump (from behind the bowler); ball to ball it moves 2 cm across and 4 cm up and down: a very repeatable release.");
  });
  it("calls a wandering release what it is", () => {
    const s = releaseSummary([rb("a", [0.0, 1.8]), rb("b", [0.3, 2.1]), rb("c", [-0.3, 1.95])])!;
    expect(releaseWords(s)).toMatch(/over middle stump .*a release that moves about\.$/);
  });
});

import { mapCsv, localDay } from "../src/lib/pitchmap";
describe("the spell as a spreadsheet", () => {
  it("has one row a ball with the figures a coach would chart, and quotes names that need it", () => {
    const csv = mapCsv([
      { id: "a", created: 1_796_800_000, name: 'Nets, "ball 1"', kmh: 120.44, kmhSigma: 3.21, length: 6.5, line: -0.3, hitting: "missing", swing: 0.12, deviation: -0.4, height: 0.8, atX: -0.35, release: [-0.43, 1.91] },
      { id: "b", created: 1_796_800_060, kmh: 126, kmhSigma: 4, length: null, line: null, hitting: null, swing: 0, deviation: null, unchecked: true },
    ], "right");
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0].split(",")).toHaveLength(18);
    const day = localDay(1_796_800_000);
    expect(day).toMatch(/^2026-12-(09|10)$/);
    expect(lines[1]).toBe(`1,"Nets, ""ball 1""",${day},120.4,3.2,6.50,Good length,-0.30,Outside off,missing,0.80,-0.35,1.91,-0.43,0.12,-0.4,yes,Inswing`);
    expect(lines[2]).toBe(`2,,${localDay(1_796_800_060)},126.0,4.0,,,,,,,,,,0.00,,no,Straight`);
  });
});

import { releaseLines } from "../src/lib/mapCard";
describe("the release on the pitch map image", () => {
  const rb = (id: string, release: [number, number] | null) => ({ id, created: 1, kmh: 120, kmhSigma: 3, length: 6, line: 0, hitting: null, swing: 0, deviation: 0, release });
  it("is short lines, with the spread from three balls on", () => {
    expect(releaseLines([rb("a", null)])).toEqual([]);
    expect(releaseLines([rb("a", [0.02, 2.1])])).toEqual(["Let go 2.10 m up,", "over middle stump"]);
    expect(releaseLines([rb("a", [-0.40, 2.00]), rb("b", [-0.44, 2.04]), rb("c", [-0.42, 1.96])])).toEqual(["Let go 2.00 m up,", "42 cm left of middle", "moving 2 cm across,", "4 cm up and down"]);
  });
});

import { sinceLast } from "../src/lib/pitchmap";
describe("one day against the day before", () => {
  const at = (d: number, h: number) => Math.floor(new Date(2026, 10, d, 10, h).getTime() / 1000);
  const mb = (id: string, created: number, kmh: number, length: number) => ({ id, created, kmh, kmhSigma: 3, length, line: 0, hitting: null, swing: 0, deviation: 0 });
  const old = [mb("a", at(3, 0), 118, 3), mb("b", at(3, 1), 120, 6.5), mb("c", at(3, 2), 122, 9.5)];
  const now = [mb("d", at(5, 0), 124, 6.2), mb("e", at(5, 1), 125, 6.6), mb("f", at(5, 2), 126, 7.0)];
  it("needs three balls on each day", () => {
    expect(sinceLast(now)).toBeNull();
    expect(sinceLast([...old.slice(0, 2), ...now])).toBeNull();
  });
  it("says what changed, when the change is clear of what so few balls can show", () => {
    const r = sinceLast([...old, ...now])!;
    expect(r.n).toBe(3); expect(r.nBefore).toBe(3);
    // 5 km/h between two tight days of three: just clear of twice its standard error (2.5 km/h)
    expect(r.text).toContain("5 km/h quicker on average (125, was 120)");
    // three lengths 3.3 m apart against three 0.4 m apart: from three balls a day that is not yet a change
    expect(r.text).toContain("lengths grouped about the same (0.4 m, was 3.3 m)");
    expect(r.text).toContain("about the same share on a good length (100%, was 33%)");
    expect(r.text).toContain("From 3 and 3 balls, differences of this size are not yet a change.");
    expect(sinceLast([...old, ...now], r.before)).toBeNull();   // nothing before the first day
  });
  it("calls two days about the same when the difference is inside their own scatter", () => {
    // the same bowler twice: 2 km/h apart on average, each day's balls 3 km/h apart
    const d1 = [117, 120, 123, 119, 121, 120].map((k, i) => mb("p" + i, at(3, i), k, 6 + 0.4 * i));
    const d2 = [119, 122, 125, 121, 123, 122].map((k, i) => mb("q" + i, at(5, i), k, 5.6 + 0.5 * i));
    const r = sinceLast([...d1, ...d2])!;
    expect(r.text).toContain("about the same pace (122 km/h, was 120)");
    expect(r.text).not.toMatch(/quicker|slower|tighter|more spread/);
    expect(r.text).toContain("lengths grouped about the same");
    // identical days: nothing to hedge
    const same = sinceLast([...d1, ...d1.map((x, i) => ({ ...x, id: "s" + i, created: at(5, i) }))])!;
    expect(same.text).toBe("about the same pace (120 km/h); 83% on a good length, as before; lengths grouped about the same (0.7 m).");
  });
  it("states a clear change in pace, in grouping and in the good-length share", () => {
    const d1 = Array.from({ length: 12 }, (_, i) => mb("p" + i, at(3, i), 118 + (i % 3), 2 + 0.9 * i));          // 2 to 11.9 m: all over the place
    const d2 = Array.from({ length: 12 }, (_, i) => mb("q" + i, at(5, i), 128 + (i % 3), 6.2 + 0.1 * i));        // all on a good length
    const r = sinceLast([...d1, ...d2])!;
    expect(r.text).toContain("10 km/h quicker on average (129, was 119)");
    expect(r.text).toContain("100% on a good length (was 17%)");
    expect(r.text).toContain("lengths tighter (0.4 m, was 3.2 m)");
    expect(r.text).not.toContain("not yet a change");
    // and the other way round
    const back = sinceLast([...d1.map((x, i) => ({ ...x, created: at(5, i) })), ...d2.map((x, i) => ({ ...x, created: at(3, i) }))])!;
    expect(back.text).toContain("10 km/h slower on average (119, was 129)");
    expect(back.text).toContain("lengths more spread");
  });
});

import { targetHits, targetZone } from "../src/lib/pitchmap";
describe("a target on the pitch map", () => {
  const tb = (id: string, length: number | null, line: number | null) => ({ id, created: 1, kmh: 120, kmhSigma: 3, length, line, hitting: null, swing: 0, deviation: 0 });
  it("is outside off for either hand", () => {
    expect(targetZone("channel", "right").x1).toBeLessThan(0);
    expect(targetZone("channel", "left").x0).toBeGreaterThan(0);
  });
  it("counts the balls in it, and those within doubt of the edge", () => {
    const bs = [tb("a", 7, -0.2), tb("b", 7, 0.2), tb("c", 8.2, -0.2), tb("d", 3, -0.2), tb("e", null, null)];
    expect(targetHits(bs, "channel", "right")).toEqual({ n: 4, hit: 1, near: 1, ids: ["a"] });
    expect(targetHits(bs, "channel", "left").ids).toEqual(["b"]);
    expect(targetHits([tb("y", 1, 0)], "yorker").hit).toBe(1);
  });
});

import { offWides } from "../src/lib/pitchmap";
describe("off-side wides", () => {
  const wb = (id: string, atX: number | null) => ({ id, created: 1, kmh: 120, kmhSigma: 3, length: 6, line: 0, hitting: null, swing: 0, deviation: 0, atX });
  it("counts balls past the guideline on the batter's off side only", () => {
    const bs = [wb("a", -1.0), wb("b", 1.0), wb("c", -0.5), wb("d", null)];
    expect(offWides(bs, "right")).toEqual({ n: 1, of: 3, ids: ["a"] });
    expect(offWides(bs, "left").ids).toEqual(["b"]);
  });
});

import { targetText } from "../src/lib/mapCard";
describe("the target on the pitch map image", () => {
  const tb = (id: string, length: number | null, line: number | null) => ({ id, created: 1, kmh: 120, kmhSigma: 3, length, line, hitting: null, swing: 0, deviation: 0 });
  it("says how many landed in it", () => {
    expect(targetText([tb("a", 7, -0.2), tb("b", 3, 0)], "channel", "right")).toBe("1 of 2 in the target: good length, just outside off");
    expect(targetText([tb("a", null, null)], "channel", "right")).toBeNull();
  });
});

describe("the name of a ball's movement", () => {
  it("reads which way from the batter's side, and counts only movement that is sure", () => {
    expect(movement({ swing: -0.15, deviation: null, sure: [true, false] }, "right").name).toBe("Outswing");
    expect(movement({ swing: -0.15, deviation: null, sure: [true, false] }, "left").name).toBe("Inswing");
    expect(movement({ swing: -0.15, deviation: 2, sure: [false, true] }, "right").name).toBe("Moved in off the pitch");
    expect(movement({ swing: 0.1, deviation: -1.5, sure: [true, true] }, "right").name).toBe("Inswing, then away off the pitch");
    expect(movement({ swing: 0.02, deviation: 0.2 }, "right").name).toBe("Straight");
    expect(movement({ swing: 0.1, deviation: null }, "right").air).toBe("in");
  });
});
