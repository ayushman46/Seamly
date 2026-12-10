// The pitch of one delivery, for the next one from the same camera position. A phone left on its tripod sees the same
// pitch ball after ball, so the marks made for one clip can start the next: the bowler checks the blue lines still sit
// on the creases instead of marking everything again.
import type { AnalysisMeta } from "../types";
import type { Mark } from "./camcal";

export interface CamSource { id: string; name: string; created: number; w: number; h: number; marks: Mark[]; markFrame: number;
  /** Cut from the same video as this clip: the same camera for certain, unless the phone was moved while it filmed. */
  sameVideo: boolean }

/** How far apart in time two clips can be and still be offered as "the same session": seconds. */
export const SAME_SESSION_S = 6 * 3600;

/**
 * The delivery whose pitch marks are the best start for this clip: another analysis, filmed in the same shape of
 * picture and within the same session, nearest in time. A track someone looked at is preferred over one kept with no
 * one looking, and a delivery cut from the same video over any other. Null when there is none.
 */
export function sameCamera(list: AnalysisMeta[], me: { id: string; created: number; w: number; h: number; source_id?: string | null; view?: string | null; player_id?: string | null },
  /** With nobody to look at the lines (lib/autoball.ts): another video counts only when it is of the same bowler. */
  strict = false): CamSource | null {
  const mySource = me.source_id ?? me.id;
  let best: CamSource | null = null, bestCost = Infinity;
  for (const m of list) {
    if (m.id === me.id || m.status !== "done") continue;
    const t = m.track, o = m.onpitch;
    const src = t?.v === 1 && (t.marks?.length ?? 0) >= 4 ? { w: t.w, h: t.h, marks: t.marks, markFrame: t.markFrame, loose: !!t.unchecked }
      : o && (o.marks?.length ?? 0) >= 4 && (o.far?.length || o.marks.some((k) => k.end === "batter"))
        ? { w: o.w, h: o.h, marks: o.far?.length ? [...o.marks.filter((k) => k.end === "bowler"), ...o.far] : o.marks, markFrame: o.markFrame, loose: false } : null;
    if (!src || !(src.w > 0) || !(src.h > 0)) continue;
    if (Math.abs(src.w / src.h - me.w / me.h) > 0.01 * (me.w / me.h)) continue;
    const gap = Math.abs((m.created ?? 0) - me.created), sameVideo = (m.source_id ?? m.id) === mySource;
    if (!sameVideo && !(gap <= SAME_SESSION_S)) continue;
    // a clip from in front and one from behind in the same session are two cameras, not one
    if (!sameVideo && me.view && m.view && m.view !== me.view) continue;
    if (strict && !sameVideo && (m.player_id ?? null) !== (me.player_id ?? null)) continue;
    const cost = Math.min(gap, SAME_SESSION_S) + (src.loose ? SAME_SESSION_S : 0) + (sameVideo ? 0 : 3 * SAME_SESSION_S);
    if (cost < bestCost) { bestCost = cost; best = { id: m.id, name: m.name, created: m.created, w: src.w, h: src.h, marks: src.marks, markFrame: src.markFrame, sameVideo }; }
  }
  return best;
}

/**
 * The next delivery to track after this one: the same bowler, the same session, filmed from an end, with no ball track
 * yet. The one bowled next comes first; failing that, the earliest of the session. Null when all are done.
 */
export function nextUntracked(list: AnalysisMeta[], me: { id: string; created: number; player_id?: string | null }): { id: string; name: string } | null {
  const rest = list.filter((m) => m.id !== me.id && m.status === "done" && !m.track && !!m.view && m.view !== "side_on"
    && (m.player_id ?? null) === (me.player_id ?? null) && Math.abs((m.created ?? 0) - me.created) <= SAME_SESSION_S)
    .sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  const n = rest.find((m) => m.created > me.created || (m.created === me.created && m.id > me.id)) ?? rest[0];
  return n ? { id: n.id, name: n.name } : null;
}

/** The marks in this clip's pixels. */
export function marksFor(s: CamSource, w: number): Mark[] {
  const k = w / s.w;
  return s.marks.map((m) => ({ ...m, px: [m.px[0] * k, m.px[1] * k] }));
}
