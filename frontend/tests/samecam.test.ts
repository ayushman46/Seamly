import { describe, expect, it } from "vitest";
import { sameCamera, marksFor, SAME_SESSION_S } from "../src/lib/samecam";
import type { AnalysisMeta } from "../src/types";
import type { Mark } from "../src/lib/camcal";

const marks: Mark[] = [
  { end: "bowler", kind: "stump_base", px: [960, 900] }, { end: "bowler", kind: "stump_top", px: [960, 760] },
  { end: "batter", kind: "stump_base", px: [958, 420] }, { end: "batter", kind: "stump_top", px: [958, 380] },
];
const meta = (id: string, created: number, extra: Partial<AnalysisMeta> = {}): AnalysisMeta =>
  ({ id, name: `ball ${id}`, created, updated: created, status: "done", ...extra }) as AnalysisMeta;
const track = (w = 1920, h = 1080, unchecked = false) => ({ v: 1, w, h, markFrame: 40, marks, unchecked }) as unknown as AnalysisMeta["track"];
const me = { id: "me", created: 10_000, w: 1280, h: 720 };

describe("the pitch of the last delivery, for the next from the same camera", () => {
  it("offers the nearest delivery in time that has a marked pitch", () => {
    const got = sameCamera([meta("a", 9_000, { track: track() }), meta("b", 9_900, { track: track() }), meta("c", 9_950)], me);
    expect(got?.id).toBe("b");
    expect(got?.markFrame).toBe(40);
  });
  it("never offers the clip itself, an unfinished analysis, another session or another shape of picture", () => {
    expect(sameCamera([meta("me", 10_000, { track: track() })], me)).toBeNull();
    expect(sameCamera([meta("a", 9_990, { track: track(), status: "failed" })], me)).toBeNull();
    expect(sameCamera([meta("a", 10_000 - SAME_SESSION_S - 5, { track: track() })], me)).toBeNull();
    expect(sameCamera([meta("a", 9_990, { track: track(1080, 1920) })], me)).toBeNull();
  });
  it("prefers a track someone looked at over one kept with no one looking", () => {
    const got = sameCamera([meta("auto", 9_990, { track: track(1920, 1080, true) }), meta("seen", 8_000, { track: track() })], me);
    expect(got?.id).toBe("seen");
    expect(sameCamera([meta("auto", 9_990, { track: track(1920, 1080, true) })], me)?.id).toBe("auto");
  });
  it("takes the pitch found for measuring on it when there is no ball track, with the far wicket", () => {
    const onpitch = { w: 1920, h: 1080, markFrame: 12, marks: marks.filter((m) => m.end === "bowler").concat(marks.filter((m) => m.end === "bowler")), far: marks.filter((m) => m.end === "batter") } as unknown as AnalysisMeta["onpitch"];
    const got = sameCamera([meta("p", 9_990, { onpitch })], me);
    expect(got?.id).toBe("p");
    expect(got?.marks.some((m) => m.end === "batter")).toBe(true);
    // one end only is not a camera for following the ball
    const near = { w: 1920, h: 1080, markFrame: 12, marks: [...marks.filter((m) => m.end === "bowler"), ...marks.filter((m) => m.end === "bowler")] } as unknown as AnalysisMeta["onpitch"];
    expect(sameCamera([meta("q", 9_990, { onpitch: near })], me)).toBeNull();
  });
  it("puts the marks in this clip's pixels", () => {
    const got = sameCamera([meta("a", 9_990, { track: track() })], me)!;
    const ms = marksFor(got, me.w);
    expect(ms[0].px[0]).toBeCloseTo(640, 6);
    expect(ms[0].px[1]).toBeCloseTo(600, 6);
    expect(ms[0].kind).toBe("stump_base");
  });
});

import { nextUntracked } from "../src/lib/samecam";
describe("the next delivery to track", () => {
  const b = (id: string, created: number, extra: Partial<AnalysisMeta> = {}) => meta(id, created, { view: "behind" as AnalysisMeta["view"], player_id: "p1", ...extra });
  const here = { id: "me", created: 10_000, player_id: "p1" };
  it("is the one bowled next, of the same bowler and session, still untracked", () => {
    const list = [b("early", 9_000), b("me", 10_000), b("done", 10_100, { track: track() }), b("next", 10_200), b("later", 10_300)];
    expect(nextUntracked(list, here)?.id).toBe("next");
  });
  it("goes back to the earliest when nothing later is left, and is null when all are tracked", () => {
    expect(nextUntracked([b("early", 9_000), b("e2", 9_500)], here)?.id).toBe("early");
    expect(nextUntracked([b("done", 10_100, { track: track() })], here)).toBeNull();
  });
  it("leaves out side-on clips, other bowlers, other sessions and unfinished analyses", () => {
    const list = [b("side", 10_100, { view: "side_on" as AnalysisMeta["view"] }), b("other", 10_100, { player_id: "p2" }), b("old", 10_000 - SAME_SESSION_S - 1), b("run", 10_100, { status: "running" })];
    expect(nextUntracked(list, here)).toBeNull();
  });
});
