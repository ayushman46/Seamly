/** Two cameras, one ball (lib/twoview.ts): real-time alignment, the same-ball check and which camera each number is from. */
import { describe, expect, it } from "vitest";
import { alignFrame, cameraOf, fuseMetrics, sameBall, sharedContacts, sinceRelease, speedFix, syncOffset, twoView, wristRise } from "../src/lib/twoview";
import type { AnalysisResult, Metric } from "../src/types";

const ev = (frame: number, method = "detected") => ({ frame, time: 0, confidence: 0.9, method });
const metric = (key: string, value: number, rating: string, needs: string[] | null, extra: Partial<Metric> = {}): Metric => ({
  key, label: key, value, unit: key.endsWith("_ms") ? "ms" : "deg", event: "br", source: "2d", confidence: 0.8, rating,
  reliability: rating === "unrated" ? "estimate" : "measured", note: null, needs_view: needs, norm: null, ref: null, explain: "", ...extra,
}) as Metric;

/** A clip at `fps` (a slow-motion factor plays it back slower) whose events are given in real seconds from the start. */
function clip(view: string, fps: number, ev_s: Record<string, number>, metrics: Metric[] = [], opts: { slowmo?: number; arm?: string; oblique?: boolean; methods?: Record<string, string> } = {}) {
  const slow = opts.slowmo ?? 1, n = Math.round(2.0 * fps * slow);
  const times = Array.from({ length: n }, (_, i) => i / fps);   // the file's own clock
  const f = (s: number) => Math.round(s * fps * slow);
  return {
    view: { view, oblique: !!opts.oblique }, fps: fps, fps_real: fps * slow, options: { slowmo_factor: slow },
    frames: { start: 0, end: n, times }, quality: { repeated_frames: 0 }, bowling_arm: { arm: opts.arm ?? "right" },
    events: Object.fromEntries(["bfc", "ffc", "uah", "br", "ft"].map((k) => [k, ev_s[k] !== undefined ? ev(f(ev_s[k]), opts.methods?.[k]) : null])),
    metrics,
  } as unknown as AnalysisResult;
}
const BALL = { bfc: 0.8, ffc: 1.0, br: 1.1, ft: 1.3 };

describe("lining two clips up", () => {
  it("measures real time from each clip's own release, slow motion divided out", () => {
    const a = clip("side_on", 240, BALL);
    const b = clip("behind", 30, BALL, [], { slowmo: 4 });   // 120 fps footage played at 30
    expect(sinceRelease(a, a.events.ffc!.frame)).toBeCloseTo(-0.1, 2);
    expect(sinceRelease(b, b.events.ffc!.frame)).toBeCloseTo(-0.1, 2);
  });
  it("finds the frame of the other camera at the same moment, at any frame rates", () => {
    const a = clip("side_on", 240, BALL), b = clip("behind", 60, BALL);
    expect(alignFrame(a, a.events.br!.frame, b)).toEqual({ frame: b.events.br!.frame, inside: true });
    expect(alignFrame(a, a.events.ffc!.frame, b).frame).toBe(b.events.ffc!.frame);
    // 0.05 s after release at 240 fps = 12 frames; at 60 fps = 3 frames
    expect(alignFrame(a, a.events.br!.frame + 12, b).frame).toBe(b.events.br!.frame + 3);
    // beyond the other clip: its last frame, flagged
    const short = { ...b, frames: { ...b.frames, end: b.events.br!.frame + 2 } } as AnalysisResult;
    expect(alignFrame(a, a.events.br!.frame + 60, short)).toEqual({ frame: b.events.br!.frame + 1, inside: false });
  });
});

describe("same ball?", () => {
  it("agrees when the arm and the stride timings match within a frame of each clip", () => {
    const s = sameBall(clip("side_on", 60, BALL), clip("behind", 60, BALL));
    expect(s.verdict).toBe("match");
    expect(s.checks.map((c) => c.label)).toEqual(["Bowling arm", "Back-foot to front-foot contact", "Front-foot contact to release"]);
    expect(sameBall(clip("side_on", 120, BALL), clip("behind", 30, BALL)).verdict).toBe("match");
  });
  it("only checks, not agrees, when a frame is too long for the timing to tell balls apart", () => {
    // 60 and 30 fps: a frame of each is 50 ms, about what two bowlers' strides differ by
    const s = sameBall(clip("side_on", 60, BALL), clip("behind", 30, BALL));
    expect(s).toMatchObject({ verdict: "unsure", coarse: true });
    expect(s.checks.every((c) => c.ok)).toBe(true);
  });
  it("flags a different bowling arm or a stride far out of time", () => {
    expect(sameBall(clip("side_on", 60, BALL), clip("behind", 60, BALL, [], { arm: "left" })).verdict).toBe("mismatch");
    expect(sameBall(clip("side_on", 60, BALL), clip("behind", 60, { ...BALL, bfc: 0.6 })).verdict).toBe("mismatch");
  });
  it("is unsure when the contacts were only estimated (nothing to compare but the arm)", () => {
    const r = clip("behind", 60, BALL, [], { methods: { bfc: "timing_prior", ffc: "timing_prior" } });
    const s = sameBall(clip("side_on", 60, BALL), r);
    expect(s.verdict).toBe("unsure");
    expect(s.checks).toHaveLength(1);
  });
});

describe("each number from the camera that sees it", () => {
  const SIDE = ["side_on"], REAR = ["behind", "front_on"], SQUARE = ["side_on", "behind", "front_on"];
  const side = clip("side_on", 60, BALL, [
    metric("front_knee_br", 165, "good", SIDE), metric("trunk_lateral_br", 30, "unrated", REAR),
    metric("release_height_pct", 108, "good", SQUARE, { confidence: 0.6 }), metric("ffc_to_br_ms", 100, "good", null),
    metric("back_knee_bfc", 150, "watch", SIDE),
  ]);
  const rear = clip("behind", 120, BALL, [
    metric("front_knee_br", 120, "unrated", SIDE), metric("trunk_lateral_br", 52, "watch", REAR),
    metric("release_height_pct", 104, "watch", SQUARE, { confidence: 0.75 }), metric("ffc_to_br_ms", 108, "good", null),
    metric("hip_shoulder_sep_bfc", 12, "good", REAR),
  ]);
  it("takes knees from side-on, side-bend from behind, and keeps the other reading of shared ones", () => {
    const rows = fuseMetrics(side, rear);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.front_knee_br.from).toBe("side");
    expect(by.front_knee_br.other).toBeNull();
    expect(by.trunk_lateral_br.from).toBe("rear");
    expect(by.trunk_lateral_br.metric.value).toBe(52);
    // both cameras measure release height and agree: weighted by each camera's measured error (7.4 side-on, 5.4 behind)
    expect(by.release_height_pct.from).toBe("both");
    const ws = 1 / 7.4 ** 2, wr = 1 / 5.4 ** 2;
    expect(by.release_height_pct.metric.value).toBeCloseTo((108 * ws + 104 * wr) / (ws + wr), 1);
    expect(by.release_height_pct.other?.value).toBe(108);
    expect(by.ffc_to_br_ms.from).toBe("rear");                // timings from the faster camera
    expect(by.hip_shoulder_sep_bfc.from).toBe("rear");
  });
  it("never uses an angled clip", () => {
    const angled = { ...rear, view: { ...rear.view, oblique: true } } as AnalysisResult;
    expect(fuseMetrics(side, angled).every((r) => r.from === "side")).toBe(true);
    expect(cameraOf(angled)).toBeNull();
    expect(cameraOf(side)).toBe("side");
    expect(cameraOf(rear)).toBe("rear");
  });
  it("makes all three back-health checks, each on its own camera", () => {
    const tv = twoView(side, rear, { age_group: "u17", style: "fast" });
    expect(tv.back?.measured).toBe(3);
    expect(tv.back?.checks.map((c) => c.status)).toEqual(["watch", "ok", "watch"]);
    expect(tv.backFrom).toEqual({ side_bend: "rear", mixed_action: "rear", back_knee: "side" });
    expect(tv.summary.unlock).toEqual(["Use slow motion (120–240 fps) on both phones to time release and foot contacts precisely."]);
  });
});

describe("shared readings and contacts", () => {
  const SQUARE = ["side_on", "behind", "front_on"];
  it("keeps the more confident reading when two cameras disagree beyond their precision", () => {
    const a = clip("side_on", 60, BALL, [metric("release_height_pct", 120, "good", SQUARE, { unit: "% height", confidence: 0.5 })]);
    const b = clip("behind", 60, BALL, [metric("release_height_pct", 100, "watch", SQUARE, { unit: "% height", confidence: 0.7 })]);
    const [row] = fuseMetrics(a, b);
    expect(row.from).toBe("rear");
    expect(row.metric.value).toBe(100);
    expect(row.other?.value).toBe(120);
  });
  it("when release heights disagree, uses the camera behind (it measures release height better)", () => {
    const a = clip("side_on", 60, BALL, [metric("release_height_pct", 130, "good", SQUARE, { unit: "% height", confidence: 0.9 })]);
    const b = clip("behind", 60, BALL, [metric("release_height_pct", 106, "watch", SQUARE, { unit: "% height", confidence: 0.6 })]);
    const [row] = fuseMetrics(a, b);
    expect([row.from, row.metric.value, row.other?.value]).toEqual(["rear", 106, 130]);
  });
  it("carries a contact one camera saw to the clip that only estimated it, at the same real time", () => {
    const side = clip("side_on", 240, BALL, [], { methods: { bfc: "timing_prior" } });
    const rear = clip("behind", 60, BALL, [], { methods: { ffc: "timing_prior" } });
    const c = sharedContacts(side, rear);
    expect(c.from).toEqual({ bfc: "rear", ffc: "side" });
    expect(c.side).toEqual({ bfc: side.events.bfc!.frame });   // the rear camera's back-foot contact, at 240 fps
    expect(c.rear).toEqual({ ffc: rear.events.ffc!.frame });
    // a contact the user set is theirs
    const set = clip("behind", 60, BALL, [], { methods: { ffc: "user" } });
    expect(sharedContacts(side, set).rear).toEqual({});
  });
  it("never carries a contact that would break the delivery's order", () => {
    const side = clip("side_on", 60, BALL);
    // the rear clip's own back-foot contact comes after the front-foot contact the side camera saw
    const rear = clip("behind", 60, { ...BALL, bfc: 1.05 }, [], { methods: { ffc: "timing_prior" } });
    expect(sharedContacts(side, rear).rear).toEqual({});
  });
});

describe("review cases", () => {
  it("doesn't judge the ball on the arm's last phase (too short, and often misread from behind)", () => {
    const a = clip("side_on", 30, { ...BALL, uah: 1.03 }, [], { methods: { bfc: "timing_prior", ffc: "timing_prior" } });
    const b = clip("behind", 30, { ...BALL, uah: 1.03 }, [], { methods: { bfc: "timing_prior", ffc: "timing_prior" } });
    expect(sameBall(a, b).verdict).toBe("unsure");
    // the upper arm read 180 ms early from behind (as on a real test clip): still only "check", not "not the same ball"
    const c = clip("behind", 30, { ...BALL, uah: 0.85 }, [], { methods: { bfc: "timing_prior", ffc: "timing_prior" } });
    expect(sameBall(a, c).verdict).toBe("unsure");
    expect(sameBall(a, c).checks.map((x) => x.label)).toEqual(["Bowling arm"]);
  });
  it("is unsure, not a match, when a stride timing is more than a frame of each clip apart but not far", () => {
    // 60 fps each: the limit is 2 frames + 5 ms = 38 ms; 50 ms apart
    expect(sameBall(clip("side_on", 60, BALL), clip("behind", 60, { ...BALL, bfc: 0.75 })).verdict).toBe("unsure");
  });
  it("treats a moment more than half a frame outside the other clip as outside", () => {
    const a = clip("side_on", 60, BALL), b = clip("behind", 60, BALL);
    const short = { ...b, frames: { ...b.frames, end: b.events.br!.frame + 1 } } as AnalysisResult;   // ends at release
    expect(alignFrame(a, a.events.br!.frame + 1, short).inside).toBe(false);
    expect(alignFrame(a, a.events.br!.frame, short).inside).toBe(true);
  });
  it("drops only the carried contact that breaks the order, and only against contacts that stay fixed", () => {
    // the rear clip estimated its back-foot contact after the front-foot contact the side camera saw: estimated, so it
    // moves, and the front-foot contact is still carried
    const side = clip("side_on", 60, BALL);
    const rear = clip("behind", 60, { ...BALL, bfc: 1.02 }, [], { methods: { bfc: "timing_prior", ffc: "timing_prior" } });
    expect(sharedContacts(side, rear).rear).toEqual({ bfc: rear.events.br!.frame - 18, ffc: rear.events.br!.frame - 6 });
  });
});

describe("lining up by the movement", () => {
  // one delivery's motion in real time: the bowling wrist swings up to release (t = 1.1 s), the feet land in turn
  const wristUp = (t: number) => 1.6 * Math.exp(-((t - 1.1) ** 2) / 0.02) - 0.4;
  const backFoot = (t: number) => (t < 0.8 ? 0.4 * Math.max(0, Math.sin((t - 0.5) * 10)) : 0) - 2.2;
  const frontFoot = (t: number) => (t > 0.8 && t < 1.0 ? 0.5 * Math.sin((t - 0.8) * 15) : 0) - 2.2;
  // `stretch`: slow motion, the file playing `stretch` times slower than real; `set`: the clip speed the analysis used;
  // `amp`: how high the wrist swings (torso lengths)
  function moving(view: string, fps: number, releaseAt: number, stretch = 1, set = stretch, amp = 1) {
    const n = Math.round(2 * fps * stretch), torso = 200, hip = 500;
    const xy: [number, number][][] = [], conf: number[][] = [];
    for (let i = 0; i < n; i++) {
      const t = i / (fps * stretch);
      const p: [number, number][] = Array.from({ length: 17 }, () => [300, 300] as [number, number]);
      p[5] = [290, hip - torso]; p[6] = [310, hip - torso]; p[11] = [295, hip]; p[12] = [305, hip];
      p[10] = [320, hip - torso * wristUp(t) * amp]; p[9] = [280, hip - torso * (-0.3)];
      p[15] = [290, hip - torso * backFoot(t)]; p[16] = [310, hip - torso * frontFoot(t)];
      xy.push(p); conf.push(Array(17).fill(0.9));
    }
    const r = clip(view, fps, { ...BALL, br: releaseAt }, [], { slowmo: stretch });
    return { ...r, fps_real: fps * set, options: { slowmo_factor: set }, keypoints2d: { names: [], xy, conf } } as AnalysisResult;
  }
  it("finds how far apart two cameras put the same release, from the motion", () => {
    // the rear camera found its release 3 frames early at 60 fps: its timeline runs 50 ms later
    const s = syncOffset(moving("side_on", 120, 1.1), moving("behind", 60, 1.05));
    expect(s.method).toBe("motion");
    expect(s.offset).toBeCloseTo(0.05, 2);
    // both found the true release: nothing to correct
    expect(syncOffset(moving("side_on", 120, 1.1), moving("behind", 60, 1.1)).offset).toBeCloseTo(0, 2);
  });
  it("keeps the releases when there's no motion to match", () => {
    expect(syncOffset(clip("side_on", 60, BALL), clip("behind", 60, BALL))).toEqual({ offset: 0, score: 0, method: "release" });
  });
  it("finds a slow-motion clip analysed at normal speed, and the clip speed that fixes it", () => {
    // the phone behind filmed 120 fps slow motion and saved it at 30 fps; the clip speed was left at 1x
    const rear4 = speedFix(moving("side_on", 240, 1.1), moving("behind", 30, 1.1, 4, 1));
    expect(rear4).toMatchObject({ cam: "rear", factor: 4, ratio: 4 });
    expect(rear4!.score).toBeGreaterThan(rear4!.as_is + 0.15);
    // the side-on phone's 240 fps saved at 30 fps
    expect(speedFix(moving("side_on", 30, 1.1, 8, 1), moving("behind", 60, 1.1))).toMatchObject({ cam: "side", factor: 8, ratio: 8 });
    // 4x set for both clips at upload, but only the phone behind filmed in slow motion: the side-on clip goes back to 1x
    expect(speedFix(moving("side_on", 60, 1.1, 1, 4), moving("behind", 30, 1.1, 4, 4))).toMatchObject({ cam: "side", factor: 1, ratio: 4 });
    // both right: nothing to fix, also when the releases are a few frames apart; no motion: nothing to say
    expect(speedFix(moving("side_on", 120, 1.1), moving("behind", 30, 1.1, 4, 4))).toBeNull();
    expect(speedFix(moving("side_on", 120, 1.1), moving("behind", 60, 1.05))).toBeNull();
    expect(speedFix(clip("side_on", 60, BALL), clip("behind", 60, BALL))).toBeNull();
    expect(twoView(moving("side_on", 240, 1.1), moving("behind", 30, 1.1, 4, 1), null).speed).toMatchObject({ cam: "rear", factor: 4 });
  });
  it("says nothing when the timing could mean either clip's speed is wrong and the wrists don't tell", () => {
    // 4x set for both at upload: the side-on phone really filmed 4x, the one behind 8x. Lowering the side-on clip to 2x
    // or raising the behind one to 8x both fit the timing; neither wrist is far off a bowler's, so no guess
    expect(speedFix(moving("side_on", 30, 1.1, 4, 4, 1.5), moving("behind", 30, 1.1, 8, 4, 1.5))).toBeNull();
  });
  it("needs the stride's timing to agree before saying a clip speed is wrong", () => {
    // the movement matches 4x better (a wrist's rise is one bump at any speed), but the contacts and release this
    // clip found say its stride takes as long as the side-on one's: two different balls, not a speed to fix
    const stretched = moving("behind", 30, 1.1, 4, 1);
    const timedLikeSide = { ...stretched, events: clip("behind", 30, BALL).events } as AnalysisResult;
    expect(speedFix(moving("side_on", 240, 1.1), timedLikeSide)).toBeNull();
  });
  it("without the contacts, goes by a wrist rising slower than any bowler's, and the movement", () => {
    const estimated = (r: AnalysisResult) => ({ ...r, events: { ...r.events, bfc: { ...r.events.bfc!, method: "timing_prior" }, ffc: { ...r.events.ffc!, method: "timing_prior" } } }) as AnalysisResult;
    // 120 fps from behind saved at 30 fps, analysed at 1x, its contacts not found
    const side = moving("side_on", 240, 1.1, 1, 1, 1.5), rear = estimated(moving("behind", 30, 1.1, 4, 1, 1.5));
    expect(wristRise(side)!).toBeGreaterThan(10);
    expect(wristRise(rear)!).toBeLessThan(5);
    expect(speedFix(side, rear)).toMatchObject({ cam: "rear", factor: 4, ratio: 4 });
    // 120 fps saved at 24 fps plays 5x slower: a 24 fps file's likeliest factors are 2x, 5x and 10x
    expect(speedFix(side, estimated(moving("behind", 24, 1.1, 5, 1, 1.5)))).toMatchObject({ cam: "rear", factor: 5 });
    // a wrist that never rises before release (a misplaced release) isn't a slow one
    const flat = { ...side, keypoints2d: { ...side.keypoints2d, xy: side.keypoints2d.xy.map((p) => p.map((q, j) => (j === 10 ? [q[0], 500] : q))) } } as AnalysisResult;
    expect(wristRise(flat)).toBeNull();
    // both at the right speed, contacts not found: both wrists rise like a bowler's, nothing to fix
    expect(speedFix(side, estimated(moving("behind", 30, 1.1, 4, 4, 1.5)))).toBeNull();
  });
});

describe("QA fixes", () => {
  const SIDE = ["side_on"], REAR = ["behind", "front_on"];
  it("doesn't raise a red flag on a value read at a contact carried from the other camera", () => {
    const side = clip("side_on", 60, BALL, [metric("back_knee_bfc", 138, "risk", SIDE, { event: "bfc" })]);
    const rear = clip("behind", 60, BALL, [metric("trunk_lateral_br", 30, "good", REAR)]);
    const plain = twoView(side, rear, { age_group: "adult", style: "fast" });
    expect(plain.back?.checks.find((c) => c.key === "back_knee")?.status).toBe("flag");
    const carried = twoView(side, rear, { age_group: "adult", style: "fast" }, undefined, undefined, { side: { bfc: 40 }, rear: {}, from: { bfc: "rear" } });
    expect(carried.rows.find((r) => r.key === "back_knee_bfc")?.metric.rating).toBe("watch");
    expect(carried.back?.checks.find((c) => c.key === "back_knee")?.status).toBe("watch");
    expect(carried.back?.checks.find((c) => c.key === "back_knee")?.text).toMatch(/In the range linked to back injury, but measured at a foot contact taken from the camera behind/);
  });
  it("gives the measuring camera's own reason for a check it couldn't make", () => {
    const side = clip("side_on", 60, BALL, [metric("back_knee_bfc", 150, "good", SIDE)]);
    const rear = clip("behind", 60, BALL, [metric("trunk_lateral_br", 30, "good", REAR),
      metric("hip_shoulder_sep_bfc", 5, "unrated", REAR, { note: "Low tracking confidence around this event." })]);
    const tv = twoView(side, rear, { age_group: "adult", style: "fast" });
    expect(tv.back?.checks.find((c) => c.key === "mixed_action")?.text).toBe("From behind: low tracking confidence around this event.");
  });
  it("says which camera didn't see a foot land", () => {
    const s = sameBall(clip("side_on", 60, BALL, [], { methods: { bfc: "timing_prior" } }), clip("behind", 60, BALL, [], { methods: { ffc: "timing_prior" } }));
    expect(s.unseen).toEqual({ side: ["bfc"], rear: ["ffc"] });
  });
});

describe("a clip whose bowling arm is still a question", () => {
  const SQUARE = ["side_on", "behind"];
  const mk = (view: string, conf: number, ms: Metric[]) => { const c = clip(view, 60, BALL, ms) as unknown as Record<string, unknown>;
    return { ...c, bowling_arm: { arm: "right", confidence: conf, source: "auto" }, coaching: { score: 90, grade: "Excellent", priorities: [], strengths: [] } } as unknown as AnalysisResult; };
  const S = [metric("front_knee_br", 175, "good", ["side_on"]), metric("trunk_forward_br", 45, "good", ["side_on"]), metric("back_knee_bfc", 160, "good", ["side_on"]), metric("release_height_pct", 115, "good", SQUARE, { unit: "% height" })];
  const R = [metric("trunk_lateral_br", 30, "good", ["behind"]), metric("release_height_pct", 114, "good", SQUARE, { unit: "% height" })];
  it("gives the pair no score and none of that clip's readings, and says which clip to settle", () => {
    const sure = twoView(mk("side_on", 0.9, S), mk("behind", 0.9, R), null);
    expect(sure.armOpen).toEqual([]); expect(sure.score).not.toBeNull();
    const tv = twoView(mk("side_on", 0.3, S), mk("behind", 0.9, R), null);
    expect(tv.armOpen).toEqual(["side"]); expect(tv.score).toBeNull(); expect(tv.grade).toBeNull();
    expect(tv.rows.map((x) => [x.key, x.from])).toEqual([["release_height_pct", "rear"], ["trunk_lateral_br", "rear"]]);
    expect(tv.summary.headline).toMatch(/arm bowls has to be confirmed/);
  });
});

describe("why the pair has no score", () => {
  const S = (margin: number) => [metric("front_knee_br", 175, "good", ["side_on"], { margin }), metric("trunk_forward_br", 45, "good", ["side_on"], { margin }), metric("back_knee_bfc", 160, "good", ["side_on"], { margin })];
  const R = (margin: number) => [metric("trunk_lateral_br", 30, "good", ["behind"], { margin })];
  it("says the readings are too close to call when enough were rated but too few are clear of their line", () => {
    const tv = twoView(clip("side_on", 60, BALL, S(90)), clip("behind", 60, BALL, R(90)), null);
    expect(tv.score).toBeNull(); expect(tv.tooClose).toBe(true);
    expect(tv.summary.headline).toMatch(/^Too many readings are too close to call/);
  });
  it("says not enough was measured when too few were rated, and neither when there is a score", () => {
    const few = twoView(clip("side_on", 60, BALL), clip("behind", 60, BALL, R(0)), null);
    expect(few.score).toBeNull(); expect(few.tooClose).toBe(false);
    expect(few.summary.headline).toMatch(/^Not enough could be measured/);
    const scored = twoView(clip("side_on", 60, BALL, S(0)), clip("behind", 60, BALL, R(0)), null);
    expect(scored.score).not.toBeNull(); expect(scored.tooClose).toBe(false);
  });
});
