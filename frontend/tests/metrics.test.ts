import { describe, expect, it } from "vitest";
import { GATES, HAND_OUT, MARGIN, REL_H, compute, metric, pyFormat, pyRound, releaseHeight2d, type Ctx } from "../src/engine/metrics";
import { adviceMargin } from "../src/engine/coaching";
import { FIXTURES, loadFixture } from "./fixtures";
import { deepDiff } from "./pyparity";

describe("pyRound / pyFormat follow Python", () => {
  it("rounds on the exact binary value, ties to even", () => {
    // expected values from CPython
    expect([2.675, 1.005, 1.45, 0.15, 0.935, 0.2375].map((x) => pyRound(x, 2))).toEqual([2.67, 1.0, 1.45, 0.15, 0.94, 0.24]);
    expect([0.15, 0.25, 0.35, 2.675, 1.45].map((x) => pyRound(x, 1))).toEqual([0.1, 0.2, 0.3, 2.7, 1.4]);
    expect([0.5, 1.5, 2.5, -2.5, -0.4, 12.5, 172.5].map((x) => pyRound(x))).toEqual([0, 2, 2, -2, 0, 12, 172]);
    expect([2.5, 12.5, 0.5, -0.4, 172.5, 1.45].map((x) => pyFormat(x, 0))).toEqual(["2", "12", "0", "-0", "172", "1"]);
    expect([pyFormat(0.125, 2), pyFormat(0.375, 2), pyFormat(2.675, 2), pyFormat(NaN, 2)]).toEqual(["0.12", "0.38", "2.67", "nan"]);
  });
});

describe("metrics.compute parity with the Python pipeline", () => {
  for (const name of FIXTURES) {
    it(name, () => {
      const call = loadFixture(name).calls.compute[0];
      // Three things the app does that the Python reference does not, set aside here and tested below: the body's size
      // for the release height taken over the whole stride, the typical error carried by each reading, and the
      // release height's note no longer quoting one precision for every camera side.
      REL_H.stride = false; REL_H.lostWrist = false;
      const cap0 = REL_H.cap, fore0 = HAND_OUT.fore; HAND_OUT.fore = 0;
      // (the rules that mark a reading down are the app's own too: off here, tested on their own below)
      const gates = { ...GATES };
      Object.assign(GATES, { expected: false, plausible: false, brSure: -1, align: false, relSideOnly: false, headInfo: false, strideInfo: false, notDelivery: false, spread: false, timingMargin: false, elbow: false });
      let out: ReturnType<typeof compute>;
      try { out = compute(call.args.ctx as Ctx); } finally { REL_H.stride = true; REL_H.lostWrist = true; REL_H.cap = cap0; HAND_OUT.fore = fore0; Object.assign(GATES, gates); }
      const asPython = out.metrics.map((m) => {
        const { margin: _margin, ...rest } = m as Record<string, unknown>;
        if (rest.key === "release_height_pct" && typeof rest.explain === "string") rest.explain = rest.explain.replace(/\.$/, ". Single-camera precision is about ± 8 points.");
        return rest;
      });
      // metrics: exact keys/order/text, numbers within 1e-6
      expect(deepDiff(asPython, call.out.metrics)).toEqual([]);
      // series: the fixture's inputs are stored rounded to 7 decimals, which moves a handful of values across a
      // 0.01 rounding boundary (Python itself reproduces those same flips when re-run on the stored inputs)
      const flips = deepDiff(out.series, call.out.series, 1e-6);
      expect(deepDiff(out.series, call.out.series, 0.01 + 1e-9)).toEqual([]);
      expect(flips.length).toBeLessThanOrEqual(8);
    });
  }
});

describe("what the app adds to the reference", () => {
  it("gives a measured reading its typical error for the camera side, and an unmeasured one none", () => {
    for (const name of FIXTURES) {
      const ctx = loadFixture(name).calls.compute[0].args.ctx as Ctx;
      for (const m of compute(ctx).metrics) {
        const shown = m.value !== null && m.reliability === "measured" && !ctx.oblique;
        const want = shown ? MARGIN[m.key]?.[ctx.view] : undefined;
        if (m.unit === "ms") { expect([name, m.key, m.margin !== undefined]).toEqual([name, m.key, shown]); continue; }
        // never under the figure measured against truth; over it by what one frame does to the reading
        if (want === undefined) expect([name, m.key, m.margin]).toEqual([name, m.key, undefined]);
        else expect([name, m.key, (m.margin as number) >= want]).toEqual([name, m.key, true]);
      }
      GATES.spread = false;
      try {
        for (const m of compute(ctx).metrics) if (m.unit !== "ms") {
          const want = m.value !== null && m.reliability === "measured" && !ctx.oblique ? MARGIN[m.key]?.[ctx.view] : undefined;
          expect([name, m.key, m.margin]).toEqual([name, m.key, want]);
        }
      } finally { GATES.spread = true; }
    }
  });

  const fx = (name: string, patch: (c: Ctx) => void = () => {}): Ctx => {
    const c = structuredClone(loadFixture(name).calls.compute[0].args.ctx) as Ctx;
    patch(c);
    return c;
  };
  const sideName = FIXTURES.find((n) => (loadFixture(n).calls.compute[0].args.ctx as Ctx).view === "side_on" && !(loadFixture(n).calls.compute[0].args.ctx as Ctx).oblique)!;
  const rearName = FIXTURES.find((n) => (loadFixture(n).calls.compute[0].args.ctx as Ctx).view === "behind" && !(loadFixture(n).calls.compute[0].args.ctx as Ctx).oblique)!;

  it("a release the engine does not believe makes every reading taken at it an estimate, until the user confirms it", () => {
    const atBr = (c: Ctx) => compute(c).metrics.filter((m) => (m.event || "").split("-").includes("br") && m.value !== null);
    const base = atBr(fx(sideName));
    expect(base.some((m) => m.reliability === "measured")).toBe(true);
    const unsure = atBr(fx(sideName, (c) => { c.ev.confidence.br = 0.3; }));
    expect(unsure.length).toBeGreaterThan(0);
    for (const m of unsure) expect([m.key, m.reliability, m.rating, m.margin]).toEqual([m.key, "estimate", "unrated", undefined]);
    const between = atBr(fx(sideName, (c) => { c.ev.method.br = "between_other_arm_tops"; }));
    for (const m of between) expect([m.key, m.reliability]).toEqual([m.key, "estimate"]);
    const confirmed = atBr(fx(sideName, (c) => { c.ev.confidence.br = 0.3; c.ev.method.br = "user"; }));
    expect(confirmed.map((m) => m.reliability)).toEqual(base.map((m) => m.reliability));
  });

  it("measures nothing on a clip that is not a delivery", () => {
    const ms = compute(fx(sideName, (c) => { c.not_delivery = true; })).metrics;
    for (const m of ms) expect([m.key, m.value, m.rating]).toEqual([m.key, null, "unrated"]);
  });

  it("shows shoulder and hip alignment from one camera as an estimate, with no action type", () => {
    const ms = compute(fx(rearName)).metrics.filter((m) => ["shoulder_alignment_bfc", "hip_shoulder_sep_bfc", "shoulder_counter_rotation"].includes(m.key));
    expect(ms.length).toBe(3);
    for (const m of ms) {
      if (m.value !== null) expect([m.key, m.reliability, m.rating]).toEqual([m.key, "estimate", "unrated"]);
      expect(m.action_type).toBeUndefined();
    }
  });

  it("rates release height side-on only, and never rates head position or the ankle gap", () => {
    const rear = compute(fx(rearName)).metrics, side = compute(fx(sideName)).metrics;
    const of = (ms: typeof rear, k: string) => ms.find((m) => m.key === k);
    const rr = of(rear, "release_height_pct")!;
    if (rr.value !== null && rr.reliability === "measured") expect(rr.rating).toBe("info");
    const ho = of(rear, "head_offset_br");
    if (ho && ho.value !== null) expect(["info", "unrated"]).toContain(ho.rating);
    const st = of(side, "stride_length_pct");
    if (st && st.value !== null) expect(["info", "unrated"]).toContain(st.rating);
    const rs = of(side, "release_height_pct")!;
    if (rs.value !== null && rs.reliability === "measured") expect(["good", "watch"]).toContain(rs.rating);
  });

  it("does not call a release height under 90% of height measured, however sure the joints", () => {
    const low = metric("release_height_pct", "Release height", 85, { confidence: 0.9, view: "side_on" });
    expect([low.value, low.reliability, low.rating, low.margin]).toEqual([85, "estimate", "unrated", undefined]);
    const ok = metric("release_height_pct", "Release height", 110, { confidence: 0.9, view: "side_on" });
    expect([ok.reliability, ok.rating, ok.margin]).toEqual(["measured", "good", 3]);
    // a confident reading outside what a body can do is kept as an estimate, not rated
    const knee = metric("front_knee_br", "Front knee at release", 80, { confidence: 0.9, view: "side_on" });
    expect([knee.value, knee.reliability, knee.rating]).toEqual([80, "estimate", "unrated"]);
  });

  it("adds what one frame does to the reading to its typical error", () => {
    const a = metric("back_knee_bfc", "Back knee", 150, { confidence: 0.9, view: "side_on" });
    const b = metric("back_knee_bfc", "Back knee", 150, { confidence: 0.9, view: "side_on", spread: 12 });
    expect([a.margin, b.margin]).toEqual([2, 12]);
  });
  it("adds half of what one frame at the release does to the release height, from any side", () => {
    for (const name of [sideName, rearName]) {
      const c = fx(name), br = c.ev.br, at = (t: number) => releaseHeight2d({ ...c, ev: { ...c.ev, br: t } })[0];
      const spread = 0.5 * Math.max(...[br - 1, br + 1].map(at).map((h) => (h === null ? 0 : Math.abs(h - (at(br) as number)))));
      const m = compute(c).metrics.find((x) => x.key === "release_height_pct")!;
      expect([name, m.reliability]).toEqual([name, "measured"]);
      expect([name, m.margin]).toEqual([name, Math.round(Math.hypot(MARGIN.release_height_pct[c.view]!, spread))]);
    }
    // the bowling elbow and hand dropped by a forearm on the next frame: the reading stays, its error grows
    const drop = (px: number) => compute(fx(sideName, (c) => { const t = c.ev.br + 1; for (const j of [c.side.c_el, c.side.c_wr]) c.kp[t][j][1] += px; })).metrics.find((x) => x.key === "release_height_pct")!;
    const c0 = fx(sideName), fore = Math.hypot(...[0, 1].map((i) => c0.kp[c0.ev.br][c0.side.c_wr][i] - c0.kp[c0.ev.br][c0.side.c_el][i]));
    expect(drop(fore).margin as number).toBeGreaterThan((drop(0).margin as number) + 2);
  });
  it("states the same error for a timing as the advice is held to, however fast the film", () => {
    const seen: string[] = [];
    for (const name of FIXTURES) {
      const c = fx(name, (x) => { x.fps_unique = 240; });
      for (const m of compute(c).metrics) if (m.unit === "ms" && m.margin !== undefined) { seen.push(name); expect(m.margin).toBe(Math.round(adviceMargin(m, 240))); }
    }
    expect(seen.length).toBeGreaterThan(0);
  });
  const relH = (ctx: Ctx, stride: boolean, lostWrist: boolean): number | null => {
    Object.assign(REL_H, { stride, lostWrist });
    try { return releaseHeight2d(ctx)[0]; } finally { Object.assign(REL_H, { stride: true, lostWrist: true }); }
  };
  it("sizes a side-on bowler from each bone at its longest over the stride, so a release height never rises", () => {
    let seen = 0;
    for (const name of FIXTURES) {
      const ctx = loadFixture(name).calls.compute[0].args.ctx as Ctx;
      const now = relH(ctx, true, false), was = relH(ctx, false, false);
      if (now === null || was === null) continue;
      if (ctx.view === "side_on") { expect(now).toBeLessThanOrEqual(was + 1e-9); seen++; } else expect(now).toBe(was);
    }
    expect(seen).toBeGreaterThan(0);
  });
  it("rebuilds the hand from the straight arm when the wrist was put on the elbow at release, and only then", () => {
    let rebuilt = 0;
    for (const name of FIXTURES) {
      const ctx = loadFixture(name).calls.compute[0].args.ctx as Ctx;
      const s = ctx.side, br = ctx.ev.br, d = (t: number) => Math.hypot(ctx.kp[t][s.c_wr][0] - ctx.kp[t][s.c_el][0], ctx.kp[t][s.c_wr][1] - ctx.kp[t][s.c_el][1]);
      const near = [-2, -1, 0, 1, 2].map((k) => br + k).filter((t) => t >= 0 && t < ctx.kp.length);
      const lost = d(br) < 0.6 * Math.max(...near.map(d));
      const now = relH(ctx, true, true), was = relH(ctx, true, false);
      if (now === null || was === null) continue;
      if (lost) { expect(now).toBeGreaterThan(was); rebuilt++; } else expect(now).toBe(was);
    }
    expect(rebuilt).toBeGreaterThan(0);   // the club clip filmed side-on: forearm a fifth of its length at the release frame
  });
});

describe("the body leaving the picture", () => {
  const frames = (n: number, wristY: number, ankleY: number, ankleConf = 0.9) => {
    const kp = Array.from({ length: n }, () => Array.from({ length: 17 }, () => [100, 300]));
    const kc = Array.from({ length: n }, () => Array(17).fill(0.9));
    for (const f of kp) { f[10] = [100, wristY]; f[15] = [90, ankleY]; f[16] = [120, ankleY]; }
    for (const c of kc) { c[15] = ankleConf; c[16] = ankleConf; }
    return { kp, kc };
  };
  it("tells a bowling hand above the top edge at release", async () => {
    const { handOutOfFrame, HAND_OUT } = await import("../src/engine/metrics");
    const was = HAND_OUT.fore; HAND_OUT.fore = 0;   // the edge alone
    try {
      expect(handOutOfFrame(frames(20, -6, 600).kp, 10, 10, 720)).toBe(true);
      expect(handOutOfFrame(frames(20, 57, 600).kp, 10, 10, 720)).toBe(false);
      expect(handOutOfFrame(frames(20, -6, 600).kp, 10, 10, null)).toBe(false);
    } finally { HAND_OUT.fore = was; }
  });
  it("tells a wrist pinned just under the top edge, where the hand has left the picture", async () => {
    const { handOutOfFrame, HAND_OUT } = await import("../src/engine/metrics");
    expect(HAND_OUT.fore).toBeGreaterThan(0);
    // a forearm of 80 px (elbow 80 px below the wrist) on every frame; the wrist's height is what varies
    const mk = (wy: number) => Array.from({ length: 20 }, () => Array.from({ length: 17 }, (_, j) => (j === 10 ? [300, wy] : j === 8 ? [300, wy + 80] : [300, 400])));
    expect(handOutOfFrame(mk(14), 10, 10, 720)).toBe(true);     // 14 px under the top: nearer than 0.3 of a forearm (24 px)
    expect(handOutOfFrame(mk(40), 10, 10, 720)).toBe(false);    // half a forearm clear of the top
  });
  it("tells feet below the bottom edge or unseen around landing and release", async () => {
    const { feetOutOfFrame } = await import("../src/engine/metrics");
    const below = frames(30, 100, 749);
    expect(feetOutOfFrame(below.kp, below.kc, 15, 18, 25, 720)).toBe(true);
    const unseen = frames(30, 100, 500, 0.05);
    expect(feetOutOfFrame(unseen.kp, unseen.kc, 15, 18, 25, 720)).toBe(true);
    const fine = frames(30, 100, 690);
    expect(feetOutOfFrame(fine.kp, fine.kc, 15, 18, 25, 720)).toBe(false);
    expect(feetOutOfFrame(fine.kp, fine.kc, null, 18, 25, 720)).toBe(false);
  });
});
