// The pitch of one delivery, for the next one from the same camera position. A phone left on its tripod sees the same
// pitch ball after ball, so the marks made for one clip can start the next: the bowler checks the blue lines still sit
// on the creases instead of marking everything again.
import type { AnalysisMeta } from "../types";
import type { Mark } from "./camcal";

export interface CamSource { id: string; name: string; created: number; w: number; h: number; marks: Mark[]; markFrame: number }

/** How far apart in time two clips can be and still be offered as "the same session": seconds. */
export const SAME_SESSION_S = 6 * 3600;

/**
 * The delivery whose pitch marks are the best start for this clip: another analysis, filmed in the same shape of
 * picture and within the same session, nearest in time. A track someone looked at is preferred over one kept with no
 * one looking. Null when there is none.
 */
export function sameCamera(list: AnalysisMeta[], me: { id: string; created: number; w: number; h: number }): CamSource | null {
  let best: CamSource | null = null, bestCost = Infinity;
  for (const m of list) {
    if (m.id === me.id || m.status !== "done") continue;
    const t = m.track, o = m.onpitch;
    const src = t?.v === 1 && (t.marks?.length ?? 0) >= 4 ? { w: t.w, h: t.h, marks: t.marks, markFrame: t.markFrame, loose: !!t.unchecked }
      : o && (o.marks?.length ?? 0) >= 4 && (o.far?.length || o.marks.some((k) => k.end === "batter"))
        ? { w: o.w, h: o.h, marks: o.far?.length ? [...o.marks.filter((k) => k.end === "bowler"), ...o.far] : o.marks, markFrame: o.markFrame, loose: false } : null;
    if (!src || !(src.w > 0) || !(src.h > 0)) continue;
    if (Math.abs(src.w / src.h - me.w / me.h) > 0.01 * (me.w / me.h)) continue;
    const gap = Math.abs((m.created ?? 0) - me.created);
    if (!(gap <= SAME_SESSION_S)) continue;
    const cost = gap + (src.loose ? SAME_SESSION_S : 0);
    if (cost < bestCost) { bestCost = cost; best = { id: m.id, name: m.name, created: m.created, w: src.w, h: src.h, marks: src.marks, markFrame: src.markFrame }; }
  }
  return best;
}

/** The marks in this clip's pixels. */
export function marksFor(s: CamSource, w: number): Mark[] {
  const k = w / s.w;
  return s.marks.map((m) => ({ ...m, px: [m.px[0] * k, m.px[1] * k] }));
}
