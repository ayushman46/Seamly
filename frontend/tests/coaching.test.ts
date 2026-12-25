import { describe, expect, it } from "vitest";
import { ADVICE, coach } from "../src/engine/coaching";
import { summary } from "../src/engine/insights";
import { FIXTURES, loadFixture } from "./fixtures";
import { deepDiff } from "./pyparity";

describe("coaching.coach parity with the Python pipeline", () => {
  for (const name of FIXTURES) {
    it(name, () => {
      const call = loadFixture(name).calls.coach[0];
      const { metrics, view, fps } = call.args;
      // the Python reference has no error gate: off here, tested on its own below
      ADVICE.gate = false;
      try { expect(deepDiff(coach(metrics, view, fps), call.out, 0)).toEqual([]); } finally { ADVICE.gate = true; }
    });
  }
});

describe("drills match the measurement", () => {
  it("gives a folding back leg its own back-leg drill, not the front-leg one", () => {
    const m = (key: string, value: number, rating: string) => ({ key, label: key, value, unit: "deg", rating, confidence: 0.8, event: "bfc", reliability: "measured", margin: 2 });
    const c = coach([m("back_knee_bfc", 140, "risk")] as unknown as Parameters<typeof coach>[0], "side_on", 60);
    expect(c.priorities[0].drill.title).toBe("Land on a firm back leg");
    expect(c.priorities[0].drill.cue).toMatch(/back foot/);
    const f = coach([m("front_knee_br", 150, "watch")] as unknown as Parameters<typeof coach>[0], "side_on", 60);
    expect(f.priorities[0].drill.title).toBe("Brace the front leg");
  });
});

describe("advice is held to the reading's own error", () => {
  type M = Parameters<typeof coach>[0];
  const m = (key: string, value: number, rating: string, margin: number | undefined, unit = "deg") =>
    ({ key, label: key, value, unit, rating, confidence: 0.8, event: "br", reliability: "measured", margin, explain: "" });
  it("says nothing about a reading within its error of the line, and lists it as too close to call", () => {
    const c = coach([m("front_knee_br", 153, "watch", 9)] as unknown as M, "side_on", 60);   // 7 under 160, error 9
    expect(c.priorities).toEqual([]);
    expect(c.close).toEqual([{ key: "front_knee_br", label: "front_knee_br", value: 153, unit: "deg", margin: 9, side: "watch" }]);
    const d = coach([m("front_knee_br", 148, "watch", 9)] as unknown as M, "side_on", 60);   // 12 under: clear
    expect(d.priorities.map((p) => p.key)).toEqual(["front_knee_br"]);
    expect(d.priorities[0].headline).toBe("Front knee at 148° ± 9 at release (aim for 160° or straighter)");
    expect(d.close).toEqual([]);
  });
  it("needs a risk reading to clear the risk line by the error too", () => {
    const watch = coach([m("trunk_lateral_br", 52, "risk", 4)] as unknown as M, "behind", 60);   // 2 past 50: watch, 7 past 45: clear
    expect(watch.priorities.map((p) => p.rating)).toEqual(["watch"]);
    const risk = coach([m("trunk_lateral_br", 56, "risk", 4)] as unknown as M, "behind", 60);
    expect(risk.priorities.map((p) => p.rating)).toEqual(["risk"]);
  });
  it("praises only what is inside the good band by more than the error", () => {
    expect(coach([m("trunk_lateral_br", 43, "good", 4)] as unknown as M, "behind", 60).strengths).toEqual([]);
    expect(coach([m("trunk_lateral_br", 38, "good", 4)] as unknown as M, "behind", 60).strengths).toEqual(["Controlled side-bend at release"]);
  });
  it("says nothing on a reading whose error is not known", () => {
    const c = coach([m("back_knee_bfc", 140, "risk", undefined)] as unknown as M, "side_on", 60);
    expect([c.priorities, c.strengths, c.close]).toEqual([[], [], []]);
  });
  it("moves the score smoothly across a line", () => {
    const three = (knee: number) => coach([m("front_knee_br", knee, knee >= 160 ? "good" : "watch", 9), m("trunk_flexion_ffc_br", 40, "good", 2),
      m("trunk_forward_br", 45, "good", 4)] as unknown as M, "side_on", 60).score as number;
    expect(Math.abs(three(160.5) - three(159.5))).toBeLessThanOrEqual(1);
    expect(three(175)).toBe(100);
    expect(three(140)).toBeLessThan(three(159.5));
    ADVICE.softScore = false;
    try { expect(three(160.5) - three(159.5)).toBeGreaterThan(10); } finally { ADVICE.softScore = true; }
  });
  it("gives no score when fewer than two readings are clear of their lines", () => {
    const three = (a: number, b: number, d: number) => coach([m("front_knee_br", a, "good", 9), m("trunk_flexion_ffc_br", b, "good", 4),
      m("trunk_forward_br", d, "good", 5)] as unknown as M, "side_on", 60);
    const none = three(162, 26, 32);   // every one within its error of the line
    expect([none.score, none.grade, none.strengths]).toEqual([null, null, []]);
    expect(none.score_breakdown).toHaveLength(3);
    expect(three(175, 26, 32).score).toBeNull();          // one clear
    expect(three(175, 35, 32).score).not.toBeNull();      // two clear
    const head = summary({ coaching: none, view: { view: "side_on" }, metrics: [] }).headline;
    expect(head).toMatch(/^Too many readings are too close to call/);
    expect(summary({ coaching: coach([], "side_on", 60), view: { view: "side_on" }, metrics: [] }).headline).toMatch(/^Not enough could be measured/);
  });
  it("calls a clip Excellent only with something to praise and nothing to fix", () => {
    const base = [m("front_knee_br", 175, "good", 9), m("trunk_flexion_ffc_br", 40, "good", 4), m("trunk_forward_br", 45, "good", 5), m("trunk_lateral_br", 30, "good", 6)];
    expect(coach(base as unknown as M, "side_on", 60).grade).toBe("Excellent");
    const fault = coach([...base, m("release_height_pct", 100, "watch", 3, "% height")] as unknown as M, "side_on", 60);
    expect(fault.score as number).toBeGreaterThanOrEqual(85);
    expect([fault.priorities.length, fault.grade]).toEqual([1, "Strong"]);
  });
  it("holds a timing to a frame plus the landing's bias", () => {
    const t = (v: number) => coach([{ ...m("ffc_to_br_ms", v, "watch", 17, "ms") }] as unknown as M, "side_on", 60);
    expect(t(160).priorities).toEqual([]);          // 20 over 140, error 21 + 17
    expect(t(190).priorities.map((p) => p.key)).toEqual(["ffc_to_br_ms"]);
  });
});
