/** Which picture a frame number stands for (engine/video.ts). */
import { describe, expect, it, vi } from "vitest";
import { FrameSource, SettleRules, pictureTimes, sampleSeconds } from "../src/engine/video";

const at30 = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i / 30);
const near = (a: number[], b: number[]) => { expect(a.length).toBe(b.length); a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9)); };

describe("the times of a file's pictures", () => {
  it("with B-frames and no edit list the first picture is two frames in on the player's clock", () => {
    const r = pictureTimes([2 / 30, 5 / 30, 3 / 30, 4 / 30, 6 / 30], null);   // (samples come in the order they are decoded)
    expect(r.t0).toBeCloseTo(2 / 30, 9); near(r.times, at30(5));
  });
  it("with an edit list they start where it says, without the frames before a cut", () => {
    const plain = pictureTimes(at30(5, 2 / 30), { start: 2 / 30, empty: 0 });
    expect(plain.t0).toBe(0); near(plain.times, at30(5));
    const late = pictureTimes(at30(5, 2 / 30), { start: 2 / 30, empty: 0.5 });
    expect(late.t0).toBeCloseTo(0.5, 9); near(late.times, at30(5));
    const cut = pictureTimes(at30(20), { start: 10 / 30, empty: 0 });
    expect(cut.t0).toBeCloseTo(0, 9); near(cut.times, at30(10));
  });
  it("with an edit list starting at 0 and a later first picture (B-frames) that picture still shows at 0", () => {
    const r = pictureTimes([2 / 30, 5 / 30, 3 / 30, 4 / 30, 6 / 30], { start: 0, empty: 0 });
    expect(r.t0).toBe(0); near(r.times, at30(5));
    // (listed piece by piece: not measured, the picture's own time still counts)
    expect(pictureTimes(at30(5, 2 / 30), { start: 0, empty: 0, pieces: true }).t0).toBeCloseTo(2 / 30, 9);
  });
});

describe("a file whose frames are listed piece by piece", () => {
  // three frames a piece, the reader adding up durations; the other track (2) starts elsewhere
  const S = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ dts: i * 100, cts: i * 100 + 50, timescale: 1000, moof_number: 1 + Math.floor(i / 3) }));
  const piece = (at?: number) => ({ trafs: [{ tfhd: { track_id: 2 }, tfdt: { baseMediaDecodeTime: 9999 } }, { tfhd: { track_id: 1 }, ...(at === undefined ? {} : { tfdt: { baseMediaDecodeTime: at } }) }] });
  it("takes each piece's own start, as the player does", () => {
    near(sampleSeconds(S, [piece(0), piece(340), piece(620)], 1), [0.05, 0.15, 0.25, 0.39, 0.49, 0.59, 0.67, 0.77, 0.87]);
  });
  it("goes on from the piece before when one does not say, and leaves a file with one table alone", () => {
    near(sampleSeconds(S, [piece(0), piece(340), piece()], 1).slice(5), [0.59, 0.69, 0.79, 0.89]);
    near(sampleSeconds(S.map(({ moof_number: _m, ...x }) => x), [], 1), S.map((x) => x.cts / 1000));
  });
});

describe("putting a wrong picture right", () => {
  it("starts a little before a picture already gone by, without first playing on from there", async () => {
    vi.stubGlobal("document", { hidden: false });
    const ts = at30(30), on = new Set<() => void>(), went: number[] = [], plays: number[] = [];
    let time = 0, playing = false, waiting: ((n: number, m: { mediaTime: number }) => void)[] = [];
    const show = (m: number) => { const w = waiting; waiting = []; w.forEach((f) => f(0, { mediaTime: m })); };
    const video = {
      paused: true, readyState: 4, duration: 1, playbackRate: 1, pause: () => { playing = false; },
      play: () => { plays.push(time); playing = true; let i = Math.floor(time * 30 + 1e-6); const step = () => { if (playing && i < 30) { show(ts[i++]); setTimeout(step, 1); } }; setTimeout(step, 0); return Promise.resolve(); },
      addEventListener: (_: string, f: () => void) => { on.add(f); }, removeEventListener: (_: string, f: () => void) => { on.delete(f); },
      requestVideoFrameCallback: (f: (n: number, m: { mediaTime: number }) => void) => { waiting.push(f); return 0; },
      get currentTime() { return time; },
      // asked for frame 14, the browser shows frame 16
      set currentTime(t: number) { time = t; went.push(t); const i = Math.floor(t * 30 + 1e-6); setTimeout(() => { for (const f of [...on]) { on.delete(f); f(); } show(ts[i === 14 ? 16 : i]); }, 0); },
    };
    const fs = new (FrameSource as unknown as new (v: unknown, u: string) => FrameSource)(video, "");
    fs.info = { width: 1, height: 1, fps: 30, frameCount: 30, duration: 1, timestamps: ts, shots: [], frameDiff: new Map() };
    (fs as unknown as { watch: () => void }).watch();
    expect(await fs.seek(14)).toBe(true);
    expect(plays).toHaveLength(1); expect(plays[0]).toBeCloseTo(ts[14] - 0.1, 6); expect(went).toHaveLength(2);
    vi.unstubAllGlobals();
  });
  it("is given up after three failures in a row or half a minute, and the check after ten wrong pictures in a row", () => {
    const r = new SettleRules();
    r.repaired(false, 1); r.repaired(false, 1); r.repaired(true, 1); r.repaired(false, 1); r.repaired(false, 1); expect(r.repair).toBe(true);
    r.repaired(false, 1); expect(r.repair).toBe(false);
    const slow = new SettleRules(); slow.repaired(true, 29000); expect(slow.repair).toBe(true); slow.repaired(true, 2000); expect(slow.repair).toBe(false);
    const c = new SettleRules();
    for (let i = 0; i < 9; i++) expect(c.wrong(i)).toBeNull();
    c.right(); for (let i = 0; i < 9; i++) expect(c.wrong(20 + i)).toBeNull();
    expect(c.wrong(29)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
  });
  it("a frame the browser will not show, with playing refused, is said to be missing and leaves the neighbour on screen", async () => {
    vi.stubGlobal("document", { hidden: false });
    // frames 0 to 9, then a skipped stretch, then 20 to 29; asked for frame 9 the browser shows the one after the gap
    const ts = [...at30(10), ...at30(10, 20 / 30)], pics = (t: number) => (t > 8.9 / 30 && t < 19 / 30 ? ts[10] : [...ts].reverse().find((x) => x <= t + 1e-9)!);
    let time = 0, waiting: ((n: number, m: { mediaTime: number }) => void)[] = [];
    const on = new Set<() => void>(), video = {
      paused: true, readyState: 4, duration: 1, playbackRate: 1, pause: () => undefined, play: vi.fn(() => Promise.reject(new Error("refused"))),
      addEventListener: (_: string, f: () => void) => { on.add(f); }, removeEventListener: (_: string, f: () => void) => { on.delete(f); },
      requestVideoFrameCallback: (f: (n: number, m: { mediaTime: number }) => void) => { waiting.push(f); return 0; },
      get currentTime() { return time; },
      set currentTime(t: number) { time = t; setTimeout(() => { for (const f of [...on]) { on.delete(f); f(); } const w = waiting; waiting = []; w.forEach((f) => f(0, { mediaTime: pics(t) })); }, 0); },
    };
    const fs = new (FrameSource as unknown as new (v: unknown, u: string) => FrameSource)(video, "");
    fs.info = { width: 1, height: 1, fps: 30, frameCount: 20, duration: 1, timestamps: ts, shots: [], frameDiff: new Map() };
    (fs as unknown as { watch: () => void }).watch();
    expect(await fs.seek(3)).toBe(true); expect(video.play).not.toHaveBeenCalled();
    expect(await fs.seek(9)).toBe(false); expect([...fs.notShown]).toEqual([9]);
    expect(time).toBeCloseTo((ts[9] + ts[10]) / 2, 6);   // not a quarter of a second before it
    expect(await fs.seek(12)).toBe(true);
    vi.unstubAllGlobals();
  });
});
