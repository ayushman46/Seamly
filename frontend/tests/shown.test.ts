/** What the result page says about a reading (lib/shown.ts): one verdict everywhere, honest camera and frame lines. */
import { describe, expect, it } from "vitest";
import { armInDoubt, backHealthLine, cameraLine, closeShown, frameReading, holdForArm, notDelivery, refilmAdvice, shownRating, shownTips } from "../src/lib/shown";
import { concerns } from "../src/lib/sanity";
import { calloutsAt } from "../src/lib/biomech";
import { summarise } from "../src/engine/progress";
import type { AnalysisResult, Coaching, Insights } from "../src/types";

const closeItem = (key: string, value = 50) => ({ key, label: key, value, unit: "deg", margin: 6, side: "watch" as const });
const prio = (key: string) => ({ key, headline: key, drill: { title: key } }) as unknown as Coaching["priorities"][number];
/** As the engine leaves a clip that is not a delivery: flagged, and no reading has a value. */
const bare = <T extends { metrics: { value: number | null }[] }>(r: T): T => ({ ...r, looks_like_delivery: false, metrics: r.metrics.map((m) => ({ ...m, value: null })) });
const ev = (frame: number, method = "detected") => ({ frame, time: frame / 50, confidence: 0.9, method });

/** A made-up result: 40 frames from frame 100, release at 120. */
function synth(over: Record<string, unknown> = {}): AnalysisResult {
  const n = 40;
  return {
    fps: 50, fps_real: 50, quality: {}, view: { view: "side_on" }, frames: { start: 100, end: 140, times: Array.from({ length: n }, (_, i) => i / 50) },
    events: { bfc: ev(105), ffc: ev(112), uah: ev(116), br: ev(120), ft: ev(130) }, events_edited: [], bowling_arm: { arm: "right", confidence: 0.9, source: "auto" },
    metrics: [{ key: "release_height_pct", label: "Release height", value: 112.7, unit: "% height", rating: "good", reliability: "measured", confidence: 0.9, margin: 3 }],
    series: { trunk_angle_2d: Array(n).fill(-32), bowling_wrist_height_pct: Array(n).fill(96), bowling_arm_elevation: Array(n).fill(15), hip_shoulder_separation: Array(n).fill(55) },
    coaching: { score: null, grade: null, score_breakdown: [], priorities: [], all_issues: [], strengths: [], disclaimer: "",
      capture_tips: ["Filmed at 25 fps, so release timing is approximate: the arm moves about 80° from one frame to the next. Film in slow motion (120–240 fps) next time for precise release and elbow measurements.",
        "Filmed from behind/in front: side-bend and arm slot are measured well. Knees can't be measured from this angle."] },
    skeleton: { stature_m: 1.8, height_source: "default" },
    ...over,
  } as unknown as AnalysisResult;
}

describe("one verdict per reading", () => {
  const c = { close: [closeItem("trunk_lateral_br")], priorities: [] };
  it("a reading on the too-close list reads so, neutrally, whatever its stored rating", () => {
    expect(shownRating(c, "trunk_lateral_br", "risk")).toEqual({ cls: "tooclose", label: "Too close to call", close: true });
    expect(shownRating(c, "trunk_lateral_br", "good").label).toBe("Too close to call");
  });
  it("leaves every other reading, and results with no list, as rated", () => {
    expect(shownRating(c, "front_knee_br", "watch")).toEqual({ cls: "watch", label: "Watch", close: false });
    expect(shownRating({ priorities: [] }, "trunk_lateral_br", "risk")).toEqual({ cls: "risk", label: "Risk", close: false });
    expect(shownRating(null, "x", "unrated").label).toBe("Estimate");
  });
  it("the 3D replay names a too-close reading without judging it", () => {
    const m = { key: "trunk_lateral_br", label: "Trunk side-bend", value: 51, unit: "deg", rating: "risk", reliability: "measured", confidence: 0.9 };
    const r = synth({ view: { view: "behind" }, metrics: [m] });
    expect(calloutsAt(r, "br").find((x) => x.key === "trunk_lateral_br")?.title).toBe("High side-bend");
    const held = synth({ view: { view: "behind" }, metrics: [m], coaching: { ...r.coaching, close: [closeItem("trunk_lateral_br", 51)] } });
    expect(calloutsAt(held, "br").find((x) => x.key === "trunk_lateral_br")?.title).toBe("Side-bend at release");
  });
  it("a session's summary carries the too-close keys for the squad page, and nothing new when there are none", () => {
    const r = synth();
    expect("close" in summarise(r)).toBe(false);
    expect(summarise({ ...r, coaching: { ...r.coaching, close: [closeItem("release_height_pct", 107)] } }).close).toEqual(["release_height_pct"]);
  });
  it("the summary leaves out a too-close item the page gives to a priority in the same area", () => {
    const r = synth();
    const s = summarise({ ...r, coaching: { ...r.coaching, priorities: [prio("front_knee_br")], close: [closeItem("front_knee_flexion", 29), closeItem("release_height_pct", 106)] } });
    expect(s.close).toEqual(["release_height_pct"]);
  });
  it("a result saved before nothing was measured on a non-delivery keeps its readings and is not blocked", () => {
    const r = synth();
    expect(r.metrics.some((m) => m.value !== null)).toBe(true);
    expect(notDelivery({ ...r, looks_like_delivery: false })).toBe(false);
    expect(notDelivery({ looks_like_delivery: false, metrics: r.metrics.map((m) => ({ ...m, value: null })) })).toBe(true);
    expect(notDelivery({ looks_like_delivery: false })).toBe(true);
  });
});

describe("a fault is listed once", () => {
  it("drops a too-close item in the same body area as a listed priority", () => {
    const c = { priorities: [prio("front_knee_br")], close: [closeItem("front_knee_flexion", 29), closeItem("release_height_pct", 106)] };
    expect(closeShown(c).map((x) => x.key)).toEqual(["release_height_pct"]);
    // and its chip elsewhere is then its own rating, in line with the priority
    expect(shownRating(c, "front_knee_flexion", "watch").label).toBe("Watch");
  });
  it("keeps it when no priority covers that area", () => {
    const c = { priorities: [prio("release_height_pct")], close: [closeItem("front_knee_flexion", 29)] };
    expect(closeShown(c).map((x) => x.key)).toEqual(["front_knee_flexion"]);
    expect(closeShown({ priorities: [] })).toEqual([]);
  });
});

describe("back-health line", () => {
  type B = NonNullable<Insights["back_health"]>;
  const check = (status: string, text: string) => ({ key: text, label: "x", status, value: null, unit: null, text });
  const b = (overall: string, checks: ReturnType<typeof check>[], measured = 0) => ({ overall, checks, measured, total: 3, advice: [], disclaimer: "" }) as unknown as B;
  it("says too close to call, not the camera angle, when a reading was merely close", () => {
    expect(backHealthLine(b("unknown", [check("unknown", "Too close to call from this clip (reads 49 ± 4)."), check("unknown", "Not measurable in this clip; film side-on.")])))
      .toBe("Too close to call from this clip");
  });
  it("still blames the view when nothing could be read from it, and keeps the other lines", () => {
    expect(backHealthLine(b("unknown", [check("unknown", "Not measurable in this clip; film from behind.")]))).toBe("Not measurable from this view");
    expect(backHealthLine(b("ok", [check("ok", "fine")], 1))).toBe("1 of 3 checks possible from this view: no red flags");
    expect(backHealthLine(b("flag", [check("flag", "bad")], 1))).toBe("Talk to a coach");
  });
});

describe("camera line and capture tips", () => {
  it("states the length of a frame, not a timing error, on an evenly timed clip with both landings found", () => {
    expect(cameraLine(synth())).toBe("50 fps: one frame is 20 ms. Slow motion (120–240 fps) is far more precise.");
    expect(cameraLine(synth({ fps_real: 240 }))).toBe("240 fps: one frame is 4 ms.");
  });
  it("says the video skipped frames, with no ±, when frames were put back", () => {
    const line = cameraLine(synth({ fps_real: 25, gap_fill: { put_back: 9, step: 0.04 } }));
    expect(line).toMatch(/^25 fps, but the video skipped frames, so timings are less sure\./);
    expect(line).not.toMatch(/±/);
  });
  it("claims no ± when a foot landing was placed from typical timing", () => {
    const r = synth({ fps_real: 240 });
    const line = cameraLine({ ...r, events: { ...r.events, ffc: ev(112, "timing_prior") } });
    expect(line).toMatch(/^240 fps\. A foot landing was placed from typical timing/);
    expect(line).not.toMatch(/±|Slow motion/);
  });
  it("on a clip that is not a delivery gives the frame rate only, and drops the tip that says what is measured well", () => {
    const r = bare(synth());
    expect(cameraLine(r)).toBe("50 fps.");
    expect(shownTips(r)).toHaveLength(1);
    expect(shownTips(r).join(" ")).not.toMatch(/measured well/);
    expect(shownTips(synth())).toHaveLength(2);
  });
  it("drops the degrees-per-frame figure on a video that skipped frames, and only there", () => {
    expect(shownTips(synth({ gap_fill: { put_back: 9, step: 0.04 } }))[0])
      .toBe("Filmed at 25 fps, so release timing is approximate. Film in slow motion (120–240 fps) next time for precise release and elbow measurements.");
    expect(shownTips(synth())[0]).toMatch(/about 80° from one frame to the next/);
  });
  it("does not suggest slow motion to a clip that is already 100 fps or more", () => {
    expect(refilmAdvice(synth())).toMatch(/in slow motion if you can/);
    expect(refilmAdvice(synth({ fps_real: 100 }))).toBe("Film again to settle them.");
    expect(refilmAdvice(synth({ fps_real: 240 }))).not.toMatch(/slow motion/);
    // a 120 fps file whose frames are each shown four times holds 30 distinct frames a second
    expect(refilmAdvice(synth({ fps_real: 120, quality: { repeated_frames: 0.75 } }))).toMatch(/slow motion/);
  });
});

describe("readings at a frame", () => {
  it("from behind names the trunk tilt side-bend, unsigned; side-on it stays trunk lean with its sign", () => {
    expect(frameReading(synth({ view: { view: "behind" } }), "trunk_angle_2d", 110)).toMatchObject({ label: "Side-bend", tag: "Side-bend", value: 32, approx: false });
    expect(frameReading(synth({ view: { view: "front_on" } }), "trunk_angle_2d", 110)).toMatchObject({ label: "Side-bend", value: 32 });
    expect(frameReading(synth(), "trunk_angle_2d", 110)).toMatchObject({ label: "Trunk lean", tag: null, value: -32 });
  });
  it("at the release frame shows the rated release height, the metric's own number", () => {
    expect(frameReading(synth(), "bowling_wrist_height_pct", 120)).toMatchObject({ label: "Release height", tag: "Release", value: 112.7, approx: false });
  });
  it("elsewhere, or with no rated release height, keeps the 3D wrist height marked ≈", () => {
    expect(frameReading(synth(), "bowling_wrist_height_pct", 119)).toMatchObject({ label: "Bowling wrist height (3D model)", value: 96, approx: true });
    expect(frameReading(synth({ metrics: [{ key: "release_height_pct", value: null }] }), "bowling_wrist_height_pct", 120)).toMatchObject({ value: 96, approx: true });
    expect(frameReading(bare(synth()), "bowling_wrist_height_pct", 120)).toMatchObject({ value: 96, approx: true });
  });
  it("marks a release height that is only an estimate from this view", () => {
    const r = synth({ view: { view: "behind" }, metrics: [{ key: "release_height_pct", value: 112.3, reliability: "estimate" }] });
    expect(frameReading(r, "bowling_wrist_height_pct", 120)).toMatchObject({ label: "Release height", value: 112.3, approx: true });
  });
  it("marks the arm's angle an estimate from behind, and has nothing for a missing series", () => {
    expect(frameReading(synth({ view: { view: "behind" } }), "bowling_arm_elevation", 110)).toMatchObject({ est: true, approx: true });
    expect(frameReading(synth(), "bowling_arm_elevation", 110)).toMatchObject({ est: false, approx: false });
    expect(frameReading(synth(), "front_knee_2d", 110)).toBeNull();
  });
});

describe("a clip that is not a delivery", () => {
  it("is a blocking concern, the only one, and absent on results saved before the field existed", () => {
    expect(notDelivery(synth())).toBe(false);
    expect(concerns(synth())).toEqual([]);
    expect(concerns(synth({ looks_like_delivery: true }))).toEqual([]);
    const cs = concerns(bare(synth()));
    expect(cs.map((x) => [x.level, x.key])).toEqual([["block", "not_delivery"]]);
    expect(cs[0].text).toMatch(/^This does not look like a bowling delivery/);
  });
});

describe("the bowling arm in doubt", () => {
  const arm = (confidence: number, view = "side_on", more = {}) => synth({ view: { view }, bowling_arm: { arm: "right", confidence, source: "auto", ...more } });
  it("asks below one half, and at a 3-to-1 split from behind or in front", () => {
    expect(armInDoubt(arm(0.49))).toBe(true); expect(armInDoubt(arm(0.5))).toBe(false);
    expect(armInDoubt(arm(0.5, "behind"))).toBe(true); expect(armInDoubt(arm(0.7, "front_on"))).toBe(false);
  });
  it("takes the engine's own word when it gave one, and the user's over both", () => {
    expect(armInDoubt(arm(0.9, "side_on", { in_doubt: true }))).toBe(true);
    expect(armInDoubt(arm(0.2, "side_on", { in_doubt: false }))).toBe(false);
    expect(armInDoubt(arm(0.1, "behind", { in_doubt: true, source: "user" }))).toBe(false);
  });
  it("rates, scores and advises nothing until it is settled, and keeps the readings", () => {
    const sure = arm(0.9), open = arm(0.2);
    for (const r of [sure, open]) Object.assign(r.coaching, { score: 82, grade: "Strong", strengths: ["Tall release"], priorities: [prio("a")], all_issues: [prio("a")], close: [closeItem("x")] });
    expect(holdForArm(sure)).toBe(sure);
    const h = holdForArm(open);
    expect(h.coaching).toMatchObject({ score: null, grade: null, strengths: [], priorities: [], all_issues: [], close: [] });
    expect(h.metrics[0]).toMatchObject({ value: 112.7, rating: "unrated", reliability: "estimate" });
    expect(open.coaching.score).toBe(82);   // (a copy: the engine's own result is left alone)
    const s = summarise(h);
    expect(s.score).toBeNull();
  });
});

describe("a reading at one frame, when the camera or the arm is not sure", () => {
  const base = (over: object) => ({ series: { trunk_angle_2d: [4] }, frames: { start: 0, end: 1 }, events: {}, metrics: [], looks_like_delivery: true,
    bowling_arm: { arm: "right", confidence: 0.9 }, view: { view: "behind" }, ...over }) as unknown as Parameters<typeof frameReading>[0];
  it("is plain from behind with a sure arm, and approximate on an angled view or a doubtful arm", () => {
    expect(frameReading(base({}), "trunk_angle_2d", 0)?.approx).toBe(false);
    expect(frameReading(base({ view: { view: "behind", oblique: true } }), "trunk_angle_2d", 0)?.approx).toBe(true);
    expect(frameReading(base({ bowling_arm: { arm: "left", confidence: 0.3, in_doubt: true } }), "trunk_angle_2d", 0)?.approx).toBe(true);
  });
});
