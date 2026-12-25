// A ball tracked with nobody looking: the camera is taken from another delivery filmed from the same spot (the same
// video, or the same session), and the ball is kept only when the flight found fits tightly. What it keeps is marked
// unchecked, as the track made when a clip from behind first opens is.
import { api } from "../api";
import type { AnalysisMeta } from "../types";
import { FrameSource } from "../engine/video";
import { isCamera, solveCamera, solveCameraPoints, worldOf, type Camera, type CameraProblem, type Mark } from "./camcal";
import { marksFor, sameCamera, type CamSource } from "./samecam";
import { grayOf, motion, type Gray, type Shift } from "./ballfind";
import { concerns } from "./sanity";
import { armInDoubt } from "./shown";
import * as T from "./tracker";

export type Unaided = { ok: true; kmh: number } | { ok: false; why: "no-video" | "no-camera" | "not-found" | "stopped" | "arm" };

/** Is the flight found good enough to keep with no one checking it? (the rule of the first, automatic track) */
export function keepable(tr: { used: number; rmsPx: number; release: { kmh: { value: number; sigma: number } } }, w: number): boolean {
  const kmh = tr.release.kmh.value;
  return tr.used >= 6 && tr.rmsPx <= Math.max(2.5, w / 600) && kmh >= 55 && kmh <= 165 && tr.release.kmh.sigma <= 0.15 * kmh;
}

/** Has no point of a w×h picture moved by more than a restored pitch may sit off its camera, under this shift? */
export function linedUp(m: Shift, usual: Shift, w: number, h: number): boolean {
  if (!(usual.matched > 0 && m.matched >= 0.5 * usual.matched)) return false;
  const lim = Math.max(3, w / 300);
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h], [w / 2, h / 2]]) if (!(Math.hypot((m.s - 1) * x + m.dx, (m.s - 1) * y + m.dy) <= lim)) return false;
  return true;
}

/** The middle difference between two pictures where `ref` has its strongest edges (people moving about do not sway a middle value). */
export function edgeDiff(ref: Gray, other: Gray): number {
  const { w, h, d } = ref, g: number[] = [], at: number[] = [];
  for (let y = 2; y < h - 2; y += 2) for (let x = 2; x < w - 2; x += 2) { const o = y * w + x; g.push(Math.abs(d[o + 1] - d[o - 1]) + Math.abs(d[o + w] - d[o - w])); at.push(o); }
  const cut = [...g].sort((a, b) => a - b)[Math.floor(g.length * 0.9)] ?? 0, diffs: number[] = [];
  for (let i = 0; i < g.length; i++) if (g[i] >= cut) {
    // both sides of the edge: an edge that has moved changes the picture on one side of where it was
    const o = at[i], e = other.d;
    diffs.push(Math.max(Math.abs(d[o] - e[o]), Math.abs(d[o - 1] - e[o - 1]), Math.abs(d[o + 1] - e[o + 1]), Math.abs(d[o - w] - e[o - w]), Math.abs(d[o + w] - e[o + w])));
  }
  diffs.sort((a, b) => a - b);
  return diffs.length ? diffs[diffs.length >> 1] : Infinity;
}

/** Does the lender's picture, at the frame its pitch was marked on, line up with this clip's? */
async function sameSpot(from: CamSource, reader: { w: number; h: number; get: (f: number) => Promise<Uint8ClampedArray> }, frame: number, frameCount: number): Promise<boolean> {
  try {
    const lender = await (api as unknown as { forTracking: (id: string) => Promise<Light> }).forTracking(from.id);
    if (!lender) return false;
    const { w, h } = reader, lf = await FrameSource.open(lender.video, 1e9, lender.result.video.reader ?? 1);
    try {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      await lf.seek(Math.max(0, Math.min(lf.info.frameCount - 1, from.markFrame))); g.drawImage(lf.video, 0, 0, w, h);
      const theirs = grayOf(g.getImageData(0, 0, w, h).data, w, h);
      const mine = grayOf(await reader.get(frame), w, h), near = grayOf(await reader.get(Math.max(0, Math.min(frameCount - 1, frame >= 4 ? frame - 4 : frame + 4))), w, h);
      // how well two frames of this clip itself match is the yardstick
      const usual = motion(near, mine), m = motion(theirs, mine);
      // no point of the picture may have moved by more than a restored pitch is allowed to sit off its camera
      if (!linedUp(m, usual, w, h)) return false;
      // and the pictures themselves must agree where the edges are (a camera moved by more than the matcher can follow
      // can come back as "not moved"): about as well as two frames of this clip do, with room for the light changing
      let mean = 0; for (let i = 0; i < mine.d.length; i += 16) mean += mine.d[i]; mean /= Math.ceil(mine.d.length / 16);
      return edgeDiff(mine, theirs) <= 3 * edgeDiff(mine, near) + 0.04 * mean;
    } finally { lf.close(); }
  } catch { return false; }   // a lender that will not open is no lender: the clip's own pitch is looked for instead
}

type Light = { meta: AnalysisMeta; result: import("../types").AnalysisResult; video: Blob } | null;

export async function trackUnaided(id: string, list: AnalysisMeta[], onProgress?: (fraction: number) => void, cancelled: () => boolean = () => false): Promise<Unaided> {
  const got = await (api as unknown as { forTracking: (id: string) => Promise<Light> }).forTracking(id);
  if (!got || !got.result.events.br) return { ok: false, why: "no-video" };
  const { meta, result, video } = got;
  // not on a clip the page itself will not vouch for (the wrong person followed, say), nor over a track made meanwhile
  // (nor while the bowling arm is a question: the ball would start from a hand, at a release, that may not be the ones)
  if (armInDoubt(result)) return { ok: false, why: "arm" };
  if (meta.track || concerns(result).some((c) => c.level === "block")) return { ok: false, why: "not-found" };
  const fs = await FrameSource.open(video, 1e9, result.video.reader ?? 1);
  try {
    const k = Math.min(1, 1920 / fs.info.width), w = Math.round(fs.info.width * k), h = Math.round(fs.info.height * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const reader = { w, h, get: async (f: number) => { await fs.seek(Math.max(0, Math.min(fs.info.frameCount - 1, f))); g.drawImage(fs.video, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; } };
    const plain = T.poseHints(result, w);
    if (!plain) return { ok: false, why: "no-camera" };
    let from = sameCamera(list, { id, created: meta.created, w, h, source_id: meta.source_id, view: meta.view, player_id: meta.player_id }, true);
    // Another video's pitch is only this clip's pitch if the phone has not moved. Nobody is looking at the lines here,
    // so the two pictures are laid over each other first: the ground and the nets must line up as two frames of one
    // clip do. (A delivery cut from the same video needs no such check.)
    if (from && !from.sameVideo && !(await sameSpot(from, reader, plain.releaseFrame, fs.info.frameCount))) from = null;
    let marks: Mark[], cam: Camera | CameraProblem, markFrame = plain.releaseFrame;
    // the release as measured on the pitch: [z, its doubt, height, its doubt, (the frame)]
    const op = meta.onpitch;
    let ms: number[] | null = T.releaseHint(op);
    if (from) {
      marks = marksFor(from, w); cam = solveCamera(marks, w, h);
      // (the marks must sit as well on their camera as a pitch restored in the tracker has to)
      if (!isCamera(cam) || !(cam.rms < Math.max(4, w / 300))) return { ok: false, why: "no-camera" };
      if (!ms) {
        // no release measured on this clip yet: measured now, on the borrowed pitch (a phone on a stand: the picture
        // is taken not to move between the frame the pitch is tied to and the others)
        const { measureWithDoubt } = await import("./onpitch");
        const rel = measureWithDoubt(result, marks, w, h, markFrame, null)?.o;
        if (rel?.release) ms = [rel.release.p[2], rel.frontSeen ? 0.25 : 0.45, rel.release.height.value, rel.release.height.sigma, ...(rel.release.topFrame != null ? [rel.release.topFrame] : [])];
      }
    } else {
      // no delivery to borrow from: the pitch is looked for in this clip itself, as when a clip from behind first opens,
      if (meta.view !== "behind") return { ok: false, why: "no-camera" };
      const { autoCamera, trackingMarks } = await import("./autocam");
      const found = await autoCamera(reader, result, undefined, cancelled);
      if (cancelled()) return { ok: false, why: "stopped" };
      // (a camera worked out from the bowler's end alone knows the far end poorly: one broadcast spinner came out 17%
      // slow against the speed gun that way, outside its own range. With nobody looking, such a ball is left for taps.)
      // (nor the two wickets alone: the pitch came out 1 to 2 m wrong in length that way, and 128 km/h read as 112 +- 6)
      if (!found || found.how === "stumps" || (found.how === "near creases" && !found.far?.length)) return { ok: false, why: "no-camera" };
      // the bowler measured on that pitch first, exactly as the page does when such a clip opens: the release it finds
      // is where the ball starts
      const { measureWithDoubt, recordOnPitch } = await import("./onpitch");
      const m = measureWithDoubt(result, found.marks, w, h, found.markFrame, found.shifts, found.tapPx);
      if (!m) return { ok: false, why: "no-camera" };
      marks = trackingMarks(found.marks, found.far); markFrame = found.markFrame;
      cam = found.far?.length ? solveCameraPoints(marks.map((q) => ({ world: worldOf(q), px: q.px })), w, h) : m.cam;
      if (!isCamera(cam)) return { ok: false, why: "no-camera" };
      if (!meta.onpitch && !(await (api as unknown as { forTracking: (id: string) => Promise<Light> }).forTracking(id))?.meta.onpitch) await api.patch(id, { onpitch: recordOnPitch(m.o, m.cam, found.markFrame, found.marks, { auto: found.how, tapPx: found.tapPx, far: found.far }) });
      const rel = m.o.release;
      if (rel) ms = [rel.p[2], m.o.frontSeen ? 0.25 : 0.45, rel.height.value, rel.height.sigma, ...(rel.topFrame != null ? [rel.topFrame] : [])];
    }
    // the release measured on the pitch, when this clip has one: where the ball starts is then measured, not assumed
    const hints = ms ? { ...plain, measured: { z: ms[0], zSigma: ms[1], height: ms[2], heightSigma: ms[3], frame: ms.length > 4 ? ms[4] : null } } : plain;
    const sc = await T.scan(reader, cam, markFrame, hints, (done, total) => onProgress?.(done / total), cancelled);
    if (cancelled()) return { ok: false, why: "stopped" };
    const a = sc ? T.autoTrack(cam, sc, hints, null) : null;
    if (!sc || !a) return { ok: false, why: "not-found" };
    const tr = T.withDoubt(a.tracked, cam, marks, a.sightings, sc.shifts, a.hints, null);
    if (!keepable(tr, w)) return { ok: false, why: "not-found" };
    const moved = a.hints.releaseFrame !== hints.releaseFrame;
    // (a track made meanwhile, by hand or in another tab, is not written over)
    if ((await (api as unknown as { forTracking: (id: string) => Promise<Light> }).forTracking(id))?.meta.track) return { ok: false, why: "not-found" };
    await api.patch(id, { track: { ...T.recordOf(cam, markFrame, marks, null, a.sightings, sc.shifts, tr, a.hints), measured: ms, release: moved ? a.hints.releaseFrame : null, releaseSigma: moved ? 1.5 : null, unchecked: true } });
    return { ok: true, kmh: tr.release.kmh.value };
  } finally { fs.close(); }
}
