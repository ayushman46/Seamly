// A ball tracked with nobody looking: the camera is taken from another delivery filmed from the same spot (the same
// video, or the same session), and the ball is kept only when the flight found fits tightly. What it keeps is marked
// unchecked, as the track made when a clip from behind first opens is.
import { api } from "../api";
import type { AnalysisMeta } from "../types";
import { FrameSource } from "../engine/video";
import { isCamera, solveCamera } from "./camcal";
import { marksFor, sameCamera } from "./samecam";
import * as T from "./tracker";

export type Unaided = { ok: true; kmh: number } | { ok: false; why: "no-video" | "no-camera" | "not-found" | "stopped" };

/** Is the flight found good enough to keep with no one checking it? (the rule of the first, automatic track) */
export function keepable(tr: { used: number; rmsPx: number; release: { kmh: { value: number; sigma: number } } }, w: number): boolean {
  const kmh = tr.release.kmh.value;
  return tr.used >= 6 && tr.rmsPx <= Math.max(2.5, w / 600) && kmh >= 55 && kmh <= 165 && tr.release.kmh.sigma <= 0.15 * kmh;
}

export async function trackUnaided(id: string, list: AnalysisMeta[], onProgress?: (fraction: number) => void, cancelled: () => boolean = () => false): Promise<Unaided> {
  const { meta, result } = await api.get(id);
  if (!result?.events.br || !api.hasVideo(id)) return { ok: false, why: "no-video" };
  const fs = await FrameSource.open(await (await fetch(api.videoUrl(id))).blob(), 1e9);
  try {
    const k = Math.min(1, 1920 / fs.info.width), w = Math.round(fs.info.width * k), h = Math.round(fs.info.height * k);
    const from = sameCamera(list, { id, created: meta.created, w, h, source_id: (meta as AnalysisMeta & { source_id?: string | null }).source_id });
    if (!from) return { ok: false, why: "no-camera" };
    const marks = marksFor(from, w), cam = solveCamera(marks, w, h), plain = T.poseHints(result, w);
    if (!isCamera(cam) || !plain) return { ok: false, why: "no-camera" };
    // the release measured on the pitch, when this clip has one: where the ball starts is then measured, not assumed
    const op = meta.onpitch, ms = op?.release && op.releaseSigma ? [op.release[2], op.front ? 0.25 : 0.45, op.release[1], op.releaseSigma[1]] : null;
    const hints = ms ? { ...plain, measured: { z: ms[0], zSigma: ms[1], height: ms[2], heightSigma: ms[3], frame: null } } : plain;
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const reader = { w, h, get: async (f: number) => { await fs.seek(Math.max(0, Math.min(fs.info.frameCount - 1, f))); g.drawImage(fs.video, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; } };
    const markFrame = hints.releaseFrame;
    const sc = await T.scan(reader, cam, markFrame, hints, (done, total) => onProgress?.(done / total), cancelled);
    if (cancelled()) return { ok: false, why: "stopped" };
    const a = sc ? T.autoTrack(cam, sc, hints, null) : null;
    if (!sc || !a) return { ok: false, why: "not-found" };
    const tr = T.withDoubt(a.tracked, cam, marks, a.sightings, sc.shifts, a.hints, null);
    if (!keepable(tr, w)) return { ok: false, why: "not-found" };
    const moved = a.hints.releaseFrame !== hints.releaseFrame;
    await api.patch(id, { track: { ...T.recordOf(cam, markFrame, marks, null, a.sightings, sc.shifts, tr, a.hints), measured: ms, release: moved ? a.hints.releaseFrame : null, releaseSigma: moved ? 1.5 : null, unchecked: true } });
    return { ok: true, kmh: tr.release.kmh.value };
  } finally { fs.close(); (api as { unload?: (id: string) => void }).unload?.(id); }
}
