/**
 * What the result page says about a reading, in one place, so every tab says the same thing: the verdict chip of a
 * metric, the back-health line, the camera line, the capture tips and the per-frame readings. Display only: nothing
 * here changes what was measured, rated or stored.
 */
import type { AnalysisResult, Coaching, Insights, Rating } from "../types";
import { AREA } from "../engine/coaching";
import { RATING_LABEL, SERIES_INFO, measuredForView } from "./constants";
import { fmt } from "./format";

/** The engine judged that the person followed is not bowling (absent on results saved before it was stored). */
// (Results saved before 24 Dec 2026 carry the flag with their readings, score and advice still in them: those are
// shown as they were. From then on nothing is measured on such a clip, which is what the page then says.)
export const notDelivery = (result: Pick<AnalysisResult, "looks_like_delivery"> & { metrics?: { value: number | null }[] }): boolean =>
  result.looks_like_delivery === false && !(result.metrics ?? []).some((m) => m.value !== null);

/** The bowling arm is not settled: the engine's cues disagree and the user has not said. Everything else (the release,
 * the angles, whose front leg it is) rests on it, so the page asks and rates nothing until it is answered. From behind
 * or in front, where the cues are weakest, a 3-to-1 split counts too. (`in_doubt`: the engine's own word, when it gave one.) */
export const armInDoubt = (result: Pick<AnalysisResult, "bowling_arm" | "view">): boolean => {
  const a = result.bowling_arm;
  if (a.source === "user") return false;
  return a.in_doubt ?? (a.confidence < 0.5 || (result.view.view !== "side_on" && a.confidence <= 0.5));
};

export const ARM_NOTE = "Depends on which arm bowls: confirm the arm first.";

/** An analysis whose bowling arm is in doubt, with its readings kept and nothing rated, scored or advised on: the one
 * place it is held back, so the page, the report, the lists and the player's trend agree. Any other comes back as it is. */
export function holdForArm<T extends Pick<AnalysisResult, "bowling_arm" | "view" | "metrics" | "coaching">>(result: T): T {
  if (!armInDoubt(result)) return result;
  return { ...result,
    metrics: result.metrics.map((m) => (m.value === null ? m : { ...m, rating: "unrated" as const, reliability: "estimate" as const, confidence: Math.min(m.confidence, 0.25), note: ARM_NOTE })),
    coaching: { ...result.coaching, score: null, grade: null, priorities: [], all_issues: [], strengths: [], close: [], score_breakdown: [] } };
}

type CloseItem = NonNullable<Coaching["close"]>[number];

/** The "too close to call" list as shown: an item that is the same fault as a listed priority (same body area: the
 * front knee at release and the knee's bend after landing) is left to the priority. */
export function closeShown(c: Pick<Coaching, "close" | "priorities"> | null | undefined): CloseItem[] {
  if (!c?.close?.length) return [];
  const taken = new Set((c.priorities ?? []).map((p) => AREA[p.key]).filter(Boolean));
  return c.close.filter((x) => !taken.has(AREA[x.key]));
}

export const CLOSE_LABEL = "Too close to call";

/** The verdict shown for a metric wherever it carries a chip: a reading on the page's "too close to call" list reads
 * so, in a neutral style, whatever its stored rating. `cls` is the chip's style class. */
export function shownRating(c: Pick<Coaching, "close" | "priorities"> | null | undefined, key: string, rating: Rating): { cls: string; label: string; close: boolean } {
  if (closeShown(c).some((x) => x.key === key)) return { cls: "tooclose", label: CLOSE_LABEL, close: true };
  return { cls: rating, label: RATING_LABEL[rating], close: false };
}

const BACK_SHORT = { ok: "No red flags", watch: "Worth watching", flag: "Talk to a coach", unknown: "Not measurable from this view" } as const;
const isClose = (text: string) => /^too close to call/i.test(text);

/** The back-health line in a few words: a partial screen is never presented as an all-clear, and a reading that is
 * merely too close to call is not blamed on the camera angle. */
export function backHealthLine(b: NonNullable<Insights["back_health"]>): string {
  if (b.overall === "ok" && b.measured < b.total) return `${b.measured} of ${b.total} checks possible from this view: no red flags`;
  if (b.overall === "unknown" && b.checks.some((c) => c.status === "unknown" && isClose(c.text))) return "Too close to call from this clip";
  return BACK_SHORT[b.overall];
}
export const backShort = (status: keyof typeof BACK_SHORT): string => BACK_SHORT[status];

type FpsLike = Pick<AnalysisResult, "fps_real"> & { quality?: { repeated_frames?: number } };
/** The clip's precision: with many exact repeats it is the distinct frame rate (as in Coaching). */
export function distinctFps(result: FpsLike): number {
  const rep = result.quality?.repeated_frames ?? 0;
  return rep >= 0.4 ? result.fps_real * (1 - rep) : result.fps_real;
}

type CamLike = FpsLike & Pick<AnalysisResult, "events" | "looks_like_delivery" | "gap_fill">;
/** The Camera line of the verdict. "one frame is M ms" is only said when the frames are evenly spaced and both foot
 * landings were found: not on a video that skipped frames, not when a landing was placed from typical timing. (Not
 * "timings ±M ms": a foot landing is found to 15 to 25 ms at best, however fast the film.) */
export function cameraLine(result: CamLike): string {
  const fps = distinctFps(result), f = fmt(fps, 0);
  if (notDelivery(result)) return `${f} fps.`;
  const tail = fps < 90 ? " Slow motion (120–240 fps) is far more precise." : "";
  if (result.gap_fill) return `${f} fps, but the video skipped frames, so timings are less sure.${tail}`;
  if ((["bfc", "ffc"] as const).some((k) => result.events[k]?.method === "timing_prior"))
    return `${f} fps. A foot landing was placed from typical timing, not seen, so timings from it are estimates.${tail}`;
  return `${f} fps: one frame is ${Math.round(1000 / fps)} ms.${tail}`;
}

/** The capture tips as shown. On a clip that is not a delivery the tip saying what this view measures well is left
 * out (nothing was measured); on a video that skipped frames the "arm moves N° per frame" figure is left out (it is
 * worked out from the nominal frame rate, and the real step was longer). */
export function shownTips(result: Pick<AnalysisResult, "coaching" | "looks_like_delivery" | "gap_fill">): string[] {
  let tips = result.coaching.capture_tips ?? [];
  if (notDelivery(result)) tips = tips.filter((t) => !/^Filmed (from behind\/in front|side-on):/.test(t));
  if (result.gap_fill) tips = tips.map((t) => t.replace(/: the arm moves about [\d.]+° from one frame to the next\./, "."));
  return tips;
}

/** What to do about the too-close readings: slow motion is not suggested to a clip that already is. */
export function refilmAdvice(result: FpsLike): string {
  return distinctFps(result) >= 100 ? "Film again to settle them." : "Film again, in slow motion if you can, to settle them.";
}

export interface Reading {
  label: string;          // in "At this frame"
  tag: string | null;     // short name for the 3D pane's tag, when it differs from the usual one
  value: number | null;
  unit: string;
  est: boolean;           // this camera view doesn't see this angle: the 3D model's estimate
  approx: boolean;        // shown with "≈"
  help: string;
}

type ReadLike = Pick<AnalysisResult, "series" | "view" | "frames" | "events" | "metrics" | "looks_like_delivery" | "bowling_arm">;
/** One per-frame reading as "At this frame" and the 3D pane's tags show it (`frame` is the video frame).
 * From behind or in front the trunk line's tilt is the side-bend, unsigned, as the video overlay names it. The 3D
 * model's wrist height is an estimate ("≈"); at the release frame the rated release height is shown in its place. */
export function frameReading(result: ReadLike, key: string, frame: number): Reading | null {
  const info = SERIES_INFO[key], series = result.series[key];
  if (!info || !series) return null;
  const t = Math.max(0, Math.min(result.frames.end - result.frames.start - 1, frame - result.frames.start));
  const raw = series[t], v = raw === null || raw === undefined || !Number.isFinite(raw) ? null : raw;
  const est = !measuredForView(key, info.plane, result.view.view);
  // (an angled camera squares up to nothing, and with the arm in doubt the frame itself may be the wrong one)
  const rough = est || !!result.view.oblique || armInDoubt(result);
  const out: Reading = { label: info.label.replace(" (on video)", ""), tag: null, value: v, unit: info.unit, est, approx: rough, help: info.help };
  if (key === "trunk_angle_2d" && result.view.view !== "side_on") {
    return { ...out, label: "Side-bend", tag: "Side-bend", value: v === null ? null : Math.abs(v), help: "The trunk line against upright, seen down the pitch" };
  }
  if (key === "bowling_wrist_height_pct") {
    const rh = result.metrics.find((m) => m.key === "release_height_pct");
    if (!notDelivery(result) && result.events.br?.frame === frame && rh && rh.value !== null && rh.value !== undefined && Number.isFinite(rh.value)) {
      const rough = rh.reliability !== "measured" || armInDoubt(result);
      return { ...out, label: "Release height", tag: "Release", value: rh.value, est: false, approx: rough,
        help: `Measured on the video, at the ball: the Release height reading${rough ? " (an estimate from this camera view)" : ""}` };
    }
    return { ...out, approx: true };
  }
  return out;
}
