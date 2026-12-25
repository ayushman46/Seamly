/**
 * Video probing and frame access in the browser (counterpart of backend/bowlnet/video.py).
 *
 * Frame-accurate access uses the container's sample table (MP4/MOV via mp4box) for exact frame times and
 * seeks an HTMLVideoElement to the middle of each frame's display interval. WebM/MKV fall back to the frame
 * rate measured while the video plays.
 */
import { median } from "./nd";

export class VideoError extends Error {}

export interface Shot { start: number; end: number }

export interface VideoInfo {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  duration: number;
  timestamps: number[];   // seconds, one per frame
  shots: Shot[];
  frameDiff: Map<number, number>;   // frame -> mean abs grey diff to the previous frame (where measured)
}

/** How frame numbers are matched to pictures, kept with each analysis (video.reader). 2: counted from the first picture on
 * the player's clock. An analysis without it was read as if that were always at 0; a file whose video starts later (after
 * its sound, or with no edit list to say where it starts) has its saved frame numbers some frames off under the new
 * reading, so such an analysis is opened the way it was made (`FrameSource.open`). */
export const READER = 2;

export const videoInfoDict = (v: VideoInfo) => ({
  width: v.width, height: v.height, fps: Math.round(v.fps * 1000) / 1000, frame_count: v.frameCount,
  duration: Math.round(v.duration * 1000) / 1000, shots: v.shots.map((s) => ({ start: s.start, end: s.end })), reader: READER,
});

/** The times a file's pictures show at, counted from the first of them, and when that one shows on the player's clock.
 * `cts`: the samples' own times. `edit`: the track's edit list, when it has one: `start`, the sample time playing starts
 * from, after `empty` seconds with no picture; `pieces`: the file's frames are listed piece by piece. */
export function pictureTimes(cts: number[], edit: { start: number; empty: number; pieces?: boolean } | null): { times: number[]; t0: number } {
  let ts = [...cts].sort((a, b) => a - b);
  if (edit) {
    // a clip trimmed without re-encoding still holds the frames before the cut, which are never shown: they are left
    // out, or every seek beside a skipped frame lands on its neighbour
    const from = edit.start - edit.empty, step = ts.length > 2 ? median(ts.slice(1).map((t, i) => t - ts[i])) : 0;
    const kept = ts.map((t) => t - from).filter((t) => t > edit.empty - 0.5 * step);
    // an edit list that starts at 0 although the first picture's own time is later (B-frames): the player shows that
    // picture at 0 all the same (measured in Chrome with the frame numbers painted in the picture; not measured, so left
    // as it was, for a late start or a file listed piece by piece)
    if (kept.length >= 3 && edit.start === 0 && edit.empty === 0 && !edit.pieces) return { times: kept.map((t) => t - kept[0]), t0: 0 };
    if (kept.length >= 3) ts = kept;
    else return { times: ts.map((t) => t - ts[0]), t0: 0 };
  }
  // (with no edit list the samples' times are the player's: with B-frames the first picture is then a frame or two in)
  return { times: ts.map((t) => t - ts[0]), t0: Math.max(0, ts[0]) };
}

type Sample = { cts: number; dts: number; timescale: number; moof_number?: number };
type Moof = { trafs?: { tfhd?: { track_id?: number }; tfdt?: { baseMediaDecodeTime?: number } }[] };
/** The samples' own times (s) in a file whose frames are listed piece by piece. Each piece says when it starts, and the
 * player goes by that; mp4box takes it from the first piece only and adds up the frames' durations from there, which in a
 * screen recording, where the pieces do not join exactly, drifted 0.26 s (16 pictures) from what is on screen.
 * `moofs`: the pieces, in file order; a sample's `moof_number` counts them from 1. */
export function sampleSeconds(samples: Sample[], moofs: Moof[], track: number): number[] {
  const late = new Map<number, number>();   // piece -> how much later it starts than the added-up durations say
  for (const s of samples) {
    if (!s.moof_number || late.has(s.moof_number)) continue;
    const at = moofs[s.moof_number - 1]?.trafs?.find((t) => t.tfhd?.track_id === track)?.tfdt?.baseMediaDecodeTime;
    // (a piece that does not say goes on from the one before it)
    late.set(s.moof_number, at === undefined ? late.get(s.moof_number - 1) ?? 0 : at - s.dts);
  }
  return samples.map((s) => (s.cts + (late.get(s.moof_number ?? 0) ?? 0)) / s.timescale);
}

// listed: an edit list says where the picture starts; plain: the times as the first reader took them, the frames before a cut counted too
type Read = { times: number[]; t0: number; listed: boolean; plain: number[] };

/** Presentation times of the video track's samples, from the container (MP4/MOV only). */
async function sampleTimes(file: Blob): Promise<Read | null> {
  try {
    const mod = await import("mp4box");
    const MP4Box = (mod.default ?? mod) as unknown as {
      createFile(): {
        onReady?: (info: { isFragmented?: boolean; tracks: { id: number; type?: string; video?: unknown; timescale: number; nb_samples: number }[] }) => void;
        onError?: (e: unknown) => void;
        onSamples?: (id: number, user: unknown, samples: Sample[]) => void;
        appendBuffer(b: ArrayBuffer & { fileStart?: number }): number;
        setExtractionOptions(id: number, user: unknown, opts: { nbSamples: number }): void;
        start(): void;
        flush(): void;
        getTrackById?(id: number): { samples?: Sample[] };
        getTrackSamplesInfo?(id: number): Sample[];
      };
    };
    const mp = MP4Box.createFile();
    return await new Promise<Read | null>((resolve) => {
      let done = false;
      mp.onError = () => { if (!done) { done = true; resolve(null); } };
      // A fragmented file (screen recorders, browsers, many downloads) has no sample table in moov: its frames are listed
      // piece by piece through the file, and only those in the part read so far are known when moov is parsed. Such a file
      // is read to its end first (a 17 s clip was cut to its first 8.3 s, and the delivery was in the rest).
      let answer = () => { if (!done) { done = true; resolve(null); } };
      mp.onReady = (info) => { answer = () => {
        if (done) return;
        const tr = info.tracks.find((t) => t.video || t.type === "video");
        if (!tr) { done = true; resolve(null); return; }
        // the sample table is in moov: read cts of every sample without extracting data
        const samples = mp.getTrackSamplesInfo?.(tr.id) ?? mp.getTrackById?.(tr.id)?.samples;
        if (samples && samples.length) {
          const edits = (mp.getTrackById?.(tr.id) as { edts?: { elst?: { entries?: { media_time: number; segment_duration: number }[] } } } | undefined)?.edts?.elst?.entries ?? [];
          const clock = (mp as unknown as { moov?: { mvhd?: { timescale?: number } } }).moov?.mvhd?.timescale || 1000;
          let empty = 0, start: number | null = null;
          for (const e of edits) { if (e.media_time === -1 || e.media_time === 0xffffffff) empty += e.segment_duration / clock; else { start = e.media_time / tr.timescale; break; } }
          done = true;
          const cts = sampleSeconds(samples, (mp as unknown as { moofs?: Moof[] }).moofs ?? [], tr.id);
          // (`plain` stays as the first reader had it, drift and all: saved frame numbers were made with it)
          resolve({ ...pictureTimes(cts, start === null ? null : { start, empty, pieces: !!info.isFragmented }), listed: start !== null, plain: pictureTimes(samples.map((s) => s.cts / s.timescale), null).times });
        } else {
          done = true;
          resolve(null);
        }
      }; if (!info.isFragmented) answer(); };
      // feed the file in chunks until the sample table (moov) is parsed: phone clips can be hundreds of MB, and
      // mp4box tells us where to continue (it jumps over the media data when moov is at the end)
      (async () => {
        const CHUNK = 4 << 20;
        let pos = 0, steps = 0;
        while (!done && pos < file.size && steps++ < 1000) {
          const buf = (await file.slice(pos, Math.min(file.size, pos + CHUNK)).arrayBuffer()) as ArrayBuffer & { fileStart?: number };
          buf.fileStart = pos;
          const next = mp.appendBuffer(buf);
          pos = typeof next === "number" && next > pos ? next : pos + buf.byteLength;
        }
        if (!done) mp.flush();
        setTimeout(() => answer(), 50);
      })().catch(() => { if (!done) { done = true; resolve(null); } });
      setTimeout(() => { if (!done) { done = true; resolve(null); } }, 15000);
    });
  } catch {
    return null;
  }
}

/** Frame rate measured from presented frames while the video plays (fallback for WebM/MKV). */
function measureFps(v: HTMLVideoElement): Promise<number | null> {
  const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, md: { mediaTime: number }) => void) => number })
    .requestVideoFrameCallback;
  if (!rvfc) return Promise.resolve(null);
  return new Promise((resolve) => {
    const times: number[] = [];
    const finish = () => {
      v.pause();
      const d = times.slice(1).map((t, i) => t - times[i]).filter((x) => x > 1e-4);
      resolve(d.length >= 5 ? 1 / median(d) : null);
    };
    const cb = (_: number, md: { mediaTime: number }) => {
      times.push(md.mediaTime);
      if (times.length < 25) rvfc.call(v, cb); else finish();
    };
    rvfc.call(v, cb);
    v.muted = true;
    v.play().catch(() => resolve(null));
    setTimeout(finish, 2500);
  });
}

type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, md: { mediaTime: number }) => void) => number };

/** When to stop putting wrong pictures right, so that a file the browser cannot be brought to show costs seconds, not
 * minutes: after three failures in a row, or 30 s in all, frames are only checked. And ten wrong ones in a row are not ten
 * wrong pictures but a clock that cannot be compared: nothing is checked any more, and those ten are not held against the file. */
export class SettleRules {
  repair = true;
  private failed = 0;
  private spent = 0;
  private run: number[] = [];
  right() { this.failed = 0; this.run = []; }
  repaired(ok: boolean, ms: number) {
    this.spent += ms;
    if (ok) this.right(); else this.failed++;
    if (this.failed >= 3 || this.spent > 30000) this.repair = false;
  }
  /** Frame i is not the one on screen. Returns the frames to forget about when the check itself is no use here. */
  wrong(i: number): number[] | null { this.run.push(i); return this.run.length >= 10 ? this.run : null; }
}

export class FrameSource {
  readonly video: HTMLVideoElement;
  readonly url: string;
  info!: VideoInfo;
  private t0 = 0;        // when the first frame shows, on the player's clock
  private constructor(video: HTMLVideoElement, url: string) { this.video = video; this.url = url; }

  /** `reader`: for the video of a saved analysis, the one its frame numbers were made with (`result.video.reader`). */
  static async open(file: Blob, maxSeconds: number, reader: number | undefined = READER): Promise<FrameSource> {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("playsinline", ""); v.setAttribute("muted", "");
    // Safari only decodes frames of a video that is in the document (kept invisible)
    v.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1";
    v.setAttribute("aria-hidden", "true");   // a decoder, not content: screen readers skip it
    v.tabIndex = -1;
    document.body.appendChild(v);
    v.src = url;
    const fail = (e: unknown) => {
      v.remove();
      URL.revokeObjectURL(url);
      throw e;
    };
    const decodeError = () => Object.assign(new VideoError("decode"), { decode: true });
    try {
      // metadata first; iOS may not fetch any frame data until play() is called, so prime with a muted play()
      await new Promise<void>((resolve, reject) => {
        v.onloadedmetadata = () => resolve();
        v.onerror = () => reject(decodeError());
        setTimeout(() => reject(new VideoError("The video took too long to load.")), 30000);
        v.load();
      });
      if (IS_IOS) await Promise.race([v.play().then(() => v.pause(), () => undefined), new Promise((r) => setTimeout(r, 3000))]);
      v.pause();
      if (v.readyState < 2) {
        await new Promise<void>((resolve, reject) => {
          v.onloadeddata = () => resolve();
          v.oncanplay = () => resolve();
          v.onerror = () => reject(decodeError());
          setTimeout(() => (v.readyState >= 2 ? resolve() : reject(new VideoError("The video took too long to load."))), 20000);
        });
      }
      if (!v.videoWidth || !v.videoHeight) throw new VideoError("The video contains no decodable frames.");
      if (!Number.isFinite(v.duration)) {
        throw new VideoError("This video has no duration in its file (e.g. a screen or browser recording). Re-save it as an MP4 and try again.");
      }
      if (v.duration > maxSeconds + 0.5) {
        throw new VideoError(`Video is ${v.duration.toFixed(0)}s long; please trim it to under ${maxSeconds.toFixed(0)}s around the delivery.`);
      }
    } catch (e) {
      if ((e as { decode?: boolean }).decode) {
        fail(new VideoError(await isHevc(file)
          ? "This browser can't decode this video: it is HEVC, as iPhone clips often are. Open Seamly in Safari, or set Settings > Camera > "
            + "Formats > Most Compatible before filming. Otherwise convert it to an MP4 (H.264) file."
          : "This browser couldn't decode this video. The file may be damaged or cut short (for example still copying, or only partly "
            + "downloaded). Save or share the clip again as an MP4 and try once more."));
      }
      fail(e);
    }
    const fs = new FrameSource(v, url);
    const read = await sampleTimes(file);
    const old = !(reader >= 2);
    let ts = (old ? read?.plain : read?.times) ?? null;
    fs.t0 = old ? 0 : read?.t0 ?? 0;
    let fps: number;
    if (ts && ts.length >= 3) {
      const d = ts.slice(1).map((t, i) => t - ts![i]).filter((x) => x > 0);
      fps = d.length ? 1 / median(d) : 30;
      // drop samples past the playable duration (edit lists can trim the end)
      ts = ts.filter((t) => t + fs.t0 < v.duration + 0.5 / fps);
      // Where a browser has been seen to land on a neighbouring picture: beside a skipped stretch, and in a file with no
      // edit list whose first picture is not at 0.
      const at = ts, step = 1 / fps;
      if (!old && ((!read!.listed && fs.t0 > 0) || at.some((x, i) => i > 0 && x - at[i - 1] > 1.5 * step))) fs.watch();
    } else {
      fps = (await measureFps(v)) ?? 30;
      fps = snapFps(fps);
      const n = Math.max(1, Math.floor(v.duration * fps + 1e-6));
      ts = Array.from({ length: n }, (_, i) => i / fps);
    }
    if (!(fps > 1 && fps < 1001)) fps = 30;
    fs.info = { width: v.videoWidth, height: v.videoHeight, fps, frameCount: ts.length, duration: ts[ts.length - 1] + 1 / fps,
      timestamps: ts, shots: [{ start: 0, end: ts.length }], frameDiff: new Map() };
    return fs;
  }

  /** Called while the analysis waits for a hidden tab to become visible again (true) and when it resumes (false). */
  onHidden: ((paused: boolean) => void) | null = null;

  /** How long has gone on fetching frames (ms) and how many, since the page loaded: for finding where the time goes. */
  static seekMs = 0;
  static seekN = 0;
  /** Show frame i (seek to the middle of its display interval). False when the picture on screen is known to be another
   * one: the browser would not show this frame (also kept in `notShown`). */
  async seek(i: number): Promise<boolean> {
    const tSeek = performance.now();
    try { await this.seekTo(i); return !this.notShown.has(i); } finally { FrameSource.seekMs += performance.now() - tSeek; FrameSource.seekN++; }
  }
  private async seekTo(i: number): Promise<void> {
    // Browsers throttle or suspend video decoding in background tabs, and a frame drawn there can be stale: wait
    // until the tab is visible again rather than analyse the wrong frames.
    if (typeof document !== "undefined" && document.hidden && !allowHidden()) {
      this.onHidden?.(true);
      await new Promise<void>((r) => {
        const on = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", on); r(); } };
        document.addEventListener("visibilitychange", on);
      });
      this.onHidden?.(false);
    }
    const v = this.video, ts = this.info.timestamps;
    const next = i + 1 < ts.length ? ts[i + 1] : ts[i] + 1 / this.info.fps;
    const t = Math.min(v.duration - 1e-3, this.t0 + (ts[i] + next) / 2);
    const half = 0.5 * (next - ts[i]);
    if (!v.paused) v.pause();
    if (Math.abs(v.currentTime - t) < 1e-6 && v.readyState >= 2) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise<void>((resolve, reject) => {
        const to = setTimeout(() => { cleanup(); reject(new VideoError("Seeking in the video timed out.")); }, 10000);
        const cleanup = () => { clearTimeout(to); v.removeEventListener("seeked", on); };
        const on = () => { cleanup(); resolve(); };
        v.addEventListener("seeked", on);
        v.currentTime = t;
      });
      // the element must be paused on the requested frame (a playing or racing element would hand us another one)
      if (v.paused && Math.abs(v.currentTime - t) <= half) break;
      v.pause();
    }
    if (this.checking) await this.settle(i, this.t0 + ts[i], t);
    // Safari can still paint the previous frame right after "seeked": wait (briefly) until the new one is presented.
    // Chrome and Firefox draw the seeked frame already.
    const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
    if (rvfc && IS_SAFARI) await new Promise<void>((r) => { rvfc.call(v, () => r()); setTimeout(r, 80); });
  }

  /** Frames asked for that the browser would not show: what was drawn for them is a neighbouring picture. */
  readonly notShown = new Set<number>();
  private checking = false;   // is the picture on screen compared with the one asked for?
  private shown = -1;         // the presentation time of the picture last put on screen
  private rules = new SettleRules();
  private watch() {
    const v = this.video as RvfcVideo;
    if (!v.requestVideoFrameCallback) return;
    this.checking = true;
    const cb = (_: number, md: { mediaTime: number }) => { this.shown = md.mediaTime; v.requestVideoFrameCallback!(cb); };
    v.requestVideoFrameCallback(cb);
  }
  /** A browser can go on showing the picture from before (or after) a skipped stretch when it is asked for one beside it:
   * check which picture is on screen, and when it is another one, play up to the right one. When that fails (a phone in
   * low-power mode refuses to play), the video goes back to where the seek left it, a neighbouring picture and not one
   * from a quarter of a second before, and the frame is noted as not shown. */
  private async settle(i: number, want: number, t: number) {
    const tol = 0.4 / this.info.fps, there = () => Math.abs(this.shown - want) <= tol;
    this.notShown.delete(i);
    for (const t1 = performance.now(); !there() && performance.now() - t1 < 40;) await new Promise((r) => setTimeout(r, 4));
    if (there()) { this.rules.right(); return; }
    if (this.rules.repair) {
      const t1 = performance.now(), fps = this.info.fps;
      // Playing on from here cannot come to a picture that is already past, as at the end of each group of frames in a file
      // with B-frames and no edit list: that starts a few frames before it straight away. At about 15 frames a second, but
      // never slower than a quarter speed; a second, longer try goes at a quarter speed.
      const ok = (this.shown < want && await this.playTo(want, 0, tol, 0.25))
        || await this.playTo(want, Math.max(0.1, 3 / fps), tol, Math.min(1, Math.max(0.25, 15 / fps))) || await this.playTo(want, 0.25, tol, 0.25);
      this.rules.repaired(ok, performance.now() - t1);
      if (ok) return;
      await this.goTo(t);
    }
    this.notShown.add(i);
    const drop = this.rules.wrong(i);
    if (drop) { this.checking = false; for (const f of drop) this.notShown.delete(f); }
  }
  private goTo(t: number): Promise<void> {
    const v = this.video;
    return new Promise((r) => { v.addEventListener("seeked", () => r(), { once: true }); setTimeout(r, 1500); v.currentTime = t; });
  }
  /** Play at `rate`, from `back` seconds before it (0: from here), until the picture that shows at `want` is on screen. */
  private async playTo(want: number, back: number, tol: number, rate: number): Promise<boolean> {
    const v = this.video as RvfcVideo;
    if (back) {
      await this.goTo(Math.max(0, want - back));
      // (beside a skipped stretch, going back into it can itself bring up the picture asked for: it is not shown again then)
      for (const t1 = performance.now(); performance.now() - t1 < 40;) {
        if (Math.abs(this.shown - want) <= tol) return true;
        await new Promise((r) => setTimeout(r, 4));
      }
    }
    return new Promise<boolean>((res) => {
      let done = false, past = 0, before = !back;   // (after going back, the first picture reported can still be the one from before)
      const end = (ok: boolean) => { if (!done) { done = true; v.pause(); v.playbackRate = 1; res(ok); } };
      const cb = (_: number, md: { mediaTime: number }) => {
        if (done) return;
        this.shown = md.mediaTime;
        if (md.mediaTime < want - tol) before = true;
        if (Math.abs(md.mediaTime - want) <= tol) end(true); else if (md.mediaTime > want + tol && (before || ++past > 2)) end(false); else v.requestVideoFrameCallback!(cb);
      };
      v.requestVideoFrameCallback!(cb);
      v.playbackRate = rate;
      v.play().catch(() => end(false));
      setTimeout(() => end(false), 1500 + 4000 * back);
    });
  }

  close() {
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.video.remove();
    URL.revokeObjectURL(this.url);
  }
}

/** Whether an MP4/MOV holds an HEVC track (its sample description names the codec "hvc1" or "hev1"). */
async function isHevc(file: Blob): Promise<boolean> {
  try {
    const part = async (a: number, b: number) => new TextDecoder("latin1").decode(await file.slice(a, b).arrayBuffer());
    const N = 4 << 20;   // the movie header sits at the start or the end of the file
    const text = await part(0, N) + (file.size > N ? await part(Math.max(N, file.size - N), file.size) : "");
    return text.includes("hvc1") || text.includes("hev1");
  } catch {
    return false;
  }
}

const IS_IOS = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1));

/** localStorage "seamly:allow-hidden" = "1" lets an analysis continue in a hidden tab (automated testing only). */
function allowHidden(): boolean {
  try { return localStorage.getItem("seamly:allow-hidden") === "1"; } catch { return false; }
}

// WebKit outside desktop/Android Chrome: Safari, and every browser on iOS (they all use WebKit there)
const IS_SAFARI = typeof navigator !== "undefined" && /AppleWebKit/.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);

function snapFps(f: number): number {
  for (const c of [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 119.88, 120, 239.76, 240]) if (Math.abs(f - c) / c < 0.03) return c;
  return f;
}

// ---------------- shot signatures (cuts) and frame differences ----------------
export interface Signature { hist: Float32Array; grey: Float32Array }

/** 64x36 HSV histogram (16x8 H/S bins, L2-normalised) + grey thumbnail, like video._shot_signature. */
export function signature(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, src: CanvasImageSource, w: number, h: number): Signature {
  ctx.drawImage(src, 0, 0, w, h, 0, 0, 64, 36);
  const { data } = ctx.getImageData(0, 0, 64, 36);
  const hist = new Float32Array(128), grey = new Float32Array(64 * 36);
  for (let i = 0; i < 64 * 36; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const v = Math.max(r, g, b), mn = Math.min(r, g, b), d = v - mn;
    const s = v === 0 ? 0 : (255 * d) / v;
    let hh = 0;
    if (d > 0) {
      if (v === r) hh = (60 * (g - b)) / d; else if (v === g) hh = 120 + (60 * (b - r)) / d; else hh = 240 + (60 * (r - g)) / d;
      if (hh < 0) hh += 360;
    }
    hist[Math.min(15, Math.floor(hh / 2 / 11.25)) * 8 + Math.min(7, Math.floor(s / 32))] += 1;
    grey[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  let n2 = 0;
  for (const x of hist) n2 += x * x;
  const nn = Math.sqrt(n2) || 1;
  for (let i = 0; i < 128; i++) hist[i] /= nn;
  return { hist, grey };
}

export function sigDistance(a: Signature, b: Signature): [number, number] {
  // 1 - correlation of the histograms, mean abs grey difference
  const n = a.hist.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a.hist[i]; mb += b.hist[i]; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a.hist[i] - ma, y = b.hist[i] - mb; num += x * y; da += x * x; db += y * y; }
  const corr = da > 0 && db > 0 ? num / Math.sqrt(da * db) : 1;
  let pd = 0;
  for (let i = 0; i < a.grey.length; i++) pd += Math.abs(a.grey[i] - b.grey[i]);
  return [1 - corr, pd / a.grey.length];
}

/** Hard cuts: a histogram jump that is large both absolutely and relative to the local motion level. */
export function segmentShots(histD: number[], pixD: number[], frames: number[], n: number, fps: number, likeToLike = false): Shot[] {
  if (n < 2 || frames.length < 2) return [{ start: 0, end: n }];
  const cuts: number[] = [];
  for (let i = 0; i < histD.length; i++) {
    const lo = Math.max(0, i - 8), hi = Math.min(histD.length, i + 9);
    const around = [...histD.slice(lo, i), ...histD.slice(i + 1, hi)];
    const local = around.length ? median(around) : 0;
    const h = histD[i], p = pixD[i];
    const strong = (h > 0.45 && p > 18) || p > 45;
    const relative = h > 4.0 * local + 0.15 && p > 12;
    // A cut between two shots of the same ground (green outfield to green pitch) barely moves the colour histogram.
    // It still shows as one frame that differs from the last far more than the frames on either side of it do
    // from theirs, with a histogram step several times the local level. (likeToLike: the app; not in the Python engine.)
    let alike = false;
    if (likeToLike && p >= 15 && h > 5.0 * local + 0.01) {
      const before = pixD.slice(lo, i), after = pixD.slice(i + 1, hi);
      alike = before.length >= 3 && after.length >= 3 && p > 1.8 * median(before) && p > 1.8 * median(after);
    }
    if (strong || relative || alike) cuts.push(frames[i + 1]);   // cut happens before this frame
  }
  const bounds = [0, ...cuts, n];
  let shots: Shot[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) if (bounds[i + 1] > bounds[i]) shots.push({ start: bounds[i], end: bounds[i + 1] });
  // merge flashes / transition frames (< ~0.2 s) into the previous shot
  const minLen = Math.max(3, Math.round(0.2 * fps));
  const merged: Shot[] = [];
  for (const s of shots) {
    if (merged.length && s.end - s.start < minLen) merged[merged.length - 1] = { start: merged[merged.length - 1].start, end: s.end };
    else merged.push(s);
  }
  if (merged.length > 1 && merged[0].end - merged[0].start < minLen) {
    merged[1] = { start: merged[0].start, end: merged[1].end };
    merged.shift();
  }
  shots = merged;
  return shots;
}

/**
 * Share of frames in [start, end) that repeat the previous frame (frame-doubling slow motion or frame-rate
 * conversion): (near) pixel-identical while a genuinely new frame nearby clearly differs.
 */
export function repeatedFraction(info: VideoInfo, start: number, end: number): number {
  if (end - start < 6) return 0;
  const d: number[] = [];
  for (let f = Math.max(1, start); f < end; f++) if (info.frameDiff.has(f)) d.push(info.frameDiff.get(f)!);
  if (!d.length) return 0;
  let rep = 0;
  for (let i = 0; i < d.length; i++) {
    let lm = 0;
    for (let k = Math.max(0, i - 4); k < Math.min(d.length, i + 5); k++) lm = Math.max(lm, d[k]);
    if (d[i] < 0.15 && d[i] < 0.1 * lm) rep++;
  }
  return rep / d.length;
}
