/** The browser's data layer (api.local.ts) with the real stage B, a make-believe browser database and the bundled
 * rendered examples' joints standing in for the models. Two imports of the module are two browser tabs. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { AnalysisResult } from "../src/types";

type Any = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const PUB = __dirname + "/../public";
const G = globalThis as Any;
G.__db = {}; G.__full = null; G.__analyse = null;

vi.mock("../src/engine/store", () => {
  const g = globalThis as Any, st = (n: string): Map<string, Any> => (g.__db[n] ??= new Map());
  const copy = (v: Any) => (v instanceof Blob ? v : structuredClone(v));
  const inRange = (k: string, r: Any) => (typeof r === "string" ? k === r : k >= r.lo && k <= r.hi);
  const write = async (_s: string[], fn: Any) => {
    const ops: Any[] = [], rec: Any = {};
    for (const n of ["meta", "result", "stagea", "blob", "player"]) rec[n] = { put: (v: Any, k: string) => ops.push([n, k, copy(v)]), delete: (k: Any) => ops.push([n, k]) };
    fn(rec);
    if (g.__full?.(ops)) throw new Error("Your browser storage is full. Delete some old analyses and try again.");
    for (const o of ops) {
      if (o.length === 3) st(o[0]).set(o[1], o[2]);
      else for (const k of [...st(o[0]).keys()]) if (inRange(k, o[1])) st(o[0]).delete(k);
    }
  };
  let n = 0;
  return {
    write, get: async (s: string, k: string) => copy(st(s).get(k)), all: async (s: string) => [...st(s).values()].map(copy),
    put: (s: string, k: string, v: Any) => write([s], (r: Any) => r[s].put(v, k)), del: (s: string, k: string) => write([s], (r: Any) => r[s].delete(k)),
    putMany: (s: string, e: [string, Any][]) => write([s], (r: Any) => e.forEach(([k, v]) => r[s].put(v, k))),
    delPrefix: (s: string, p: string) => write([s], (r: Any) => r[s].delete({ lo: p, hi: p + "\uffff" })),
    entriesWithPrefix: async (s: string, p: string) => [...st(s)].filter(([k]) => k.startsWith(p)),
    keysWithPrefix: async (s: string, p: string) => [...st(s).keys()].filter((k) => k.startsWith(p)),
    freeSpace: async () => null, persist: async () => undefined, newId: () => `id${n++}`,
  };
});
// one copy for every "tab", or an AnalysisError thrown in one is not one in the other
vi.mock("../src/engine/common", async (orig) => ({ ...(await orig<object>()) }));
// (no models are run: the two modules that load the runtime are left out)
vi.mock("../src/engine/detector", () => ({}));
vi.mock("../src/engine/lifter", () => ({}));
vi.mock("../src/engine/pipeline", async (orig) => ({ ...(await orig<object>()), analyseVideo: (...a: Any[]) => (globalThis as Any).__analyse(...a), loadModels: async () => ({}) }));
vi.stubGlobal("navigator", { userAgent: "node" });
vi.stubGlobal("fetch", async (u: Any) => {   // the mesh asset, from public/
  try { return new Response(readFileSync(PUB + String(u).replace(/^https?:\/\/[^/]+/, "").replace(/\?.*/, ""))); }
  catch { return new Response("", { status: 404 }); }
});
vi.spyOn(console, "error").mockImplementation(() => undefined);
vi.spyOn(console, "warn").mockImplementation(() => undefined);

const joints = (n: string) => JSON.parse(readFileSync(`${PUB}/samples/${n}/bundle.json`, "utf8")).stagea;
const CLUB = joints("club"), NETS = joints("nets-behind");
const tab = async () => { vi.resetModules(); return ((await import("../src/api.local")) as Any).api; };
const meta = (id: string) => G.__db.meta.get(id);
const blobs = (p: string) => [...(G.__db.blob ?? new Map()).keys()].filter((k: string) => k.startsWith(p));
const clip = () => new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 1, 2, 3, 4, 5, 6, 7, 8, 9])], "ball.mp4", { type: "video/mp4" });
const pause = (ms = 100) => new Promise((r) => setTimeout(r, ms));
/** What the models would give: these joints, with the options asked for (or the given failure after the frames are read). */
const models = (A: Any, fail?: string) => async (_f: Any, opts: Any, _p: Any, _s: Any, onFrame: Any) => {
  const a = structuredClone(A);
  a.meta.options = { ...a.meta.options, ...opts };
  for (let i = 0; i < a.kp.length; i++) onFrame(i, new Blob(["frame"]));
  if (fail) throw new Error(fail);
  return { stageA: a };
};
const done = async (api: Any, id: string) => {
  for (let i = 0; i < 400; i++) { const m = await api.status(id); if (m.status === "done" || m.status === "failed") return m; await pause(25); }
  throw new Error("timed out");
};
const upload = async (api: Any, A: Any) => { G.__analyse = models(A); const { id } = await api.upload(clip(), { bowling_arm: "auto", slowmo_factor: 1 }); await done(api, id); return id as string; };
const pace = { release: 10, arrival: 30, target: "stumps", bounced: true, pitch: 20, kmh: 118, lo: 112, hi: 124 };
const at = (r: AnalysisResult, k: "br" | "ffc") => r.events[k]!.frame;

vi.setConfig({ testTimeout: 60000 });   // (stage B, for real, several times over)
beforeEach(() => { G.__db = {}; G.__full = null; });

describe("a re-analysis that doesn't finish", () => {
  it("puts back the ball speed and the no-ball check with the analysis it keeps", async () => {
    const api = await tab(), id = await upload(api, CLUB), r = (await api.get(id)).result;
    await api.patch(id, { pace, crease: { line: { a: [1, 1], b: [2, 2] }, frame: at(r, "ffc"), behind_cm: 3, band_cm: 1, verdict: "legal" } });
    G.__analyse = models(CLUB, "gpu lost");
    await api.rerun(id, { slowmo_factor: 2 });
    const m = await done(api, id);
    expect(m.status).toBe("done"); expect(m.notice).toMatch(/previous result is kept/);
    expect(meta(id).pace.kmh).toBe(118); expect(meta(id).crease.verdict).toBe("legal");
  });
  it("does the same when the page was closed in the middle, and clears that run's frames away", async () => {
    let api = await tab(); const id = await upload(api, CLUB), kept = meta(id).gen;
    await api.patch(id, { pace });
    G.__analyse = (_f: Any, _o: Any, _p: Any, _s: Any, onFrame: Any) => { for (let i = 0; i < 48; i++) onFrame(i, new Blob(["x"])); return new Promise(() => undefined); };
    await api.rerun(id, { slowmo_factor: 2 }); await pause(200);
    expect(blobs(id).filter((k) => !k.startsWith(`${id}/${kept}`) && k !== `${id}/input`).length).toBe(48);
    api = await tab();   // the page is opened again
    const m = await api.status(id); await pause();
    expect(m.status).toBe("done"); expect(m.pace?.kmh ?? meta(id).pace.kmh).toBe(118);
    expect(blobs(id).filter((k) => !k.startsWith(`${id}/${kept}`) && k !== `${id}/input`)).toEqual([]);
  });
  it("stops once when the storage is full, and leaves no video behind that nothing lists", async () => {
    const api = await tab(), { setBackend } = await import("../src/engine/common");
    setBackend("webgpu");
    let runs = 0; const run = models(CLUB);
    G.__analyse = (...a: Any[]) => { runs++; return (run as Any)(...a); };
    G.__full = (ops: Any[]) => ops.some((o) => o[0] === "blob" && /f\/\d+$/.test(o[1]) && o.length === 3);
    const { id } = await api.upload(clip(), { bowling_arm: "auto", slowmo_factor: 1 }), m = await done(api, id);
    expect(runs).toBe(1); expect(m.error).toMatch(/^Your browser storage is full/);
    G.__db = {}; const again = await tab(); await again.list();
    G.__full = (ops: Any[]) => ops.some((o) => o[0] === "meta" && o.length === 3);
    await expect(again.upload(clip(), { bowling_arm: "auto", slowmo_factor: 1 })).rejects.toThrow(/storage is full/);
    expect(blobs("")).toEqual([]); expect(await again.list()).toEqual([]);
  });
});

describe("the user's own corrections", () => {
  it("keeps a landing put back on the frame first found, after moving the release moved it", async () => {
    const api = await tab(), id = await upload(api, CLUB), a = (await api.get(id)).result;
    let by = 0;   // a small move of the release that this clip's landing follows
    for (const d of [-2, 2, -3, 3]) {
      if (at((await api.recompute(id, { events: { br: at(a, "br") + d } })).result, "ffc") !== at(a, "ffc")) { by = d; break; }
    }
    expect(by).not.toBe(0);
    const back = (await api.recompute(id, { events: { ffc: at(a, "ffc") } })).result;
    expect(at(back, "ffc")).toBe(at(a, "ffc")); expect(at(back, "br")).toBe(at(a, "br") + by);
    // with every marker back where the app had it, nothing is an edit any more
    await api.recompute(id, { events: { br: at(a, "br"), ffc: at(a, "ffc") } });
    expect(meta(id).overrides.events).toEqual({});
  });
  it("keeps the camera side the user set through a change of clip speed", async () => {
    const api = await tab(), id = await upload(api, CLUB);
    await api.recompute(id, { view: "behind" });
    await api.rerun(id, { slowmo_factor: 2 }); await done(api, id);
    expect(meta(id).view).toBe("behind");
  });
  it("drops the figures measured on the pitch from the other arm, and keeps the user's marks", async () => {
    const api = await tab(), id = await upload(api, NETS), marks = [0, 1, 2, 3].map((i) => ({ end: "bowler", kind: "off_base", px: [i, i] }));
    await api.patch(id, { onpitch: { v: 1, w: 1280, h: 720, markFrame: 0, marks, release: [0.4, 2.1, -1], releaseSigma: [0.1, 0.1], front: null, back: null, stride: null, stature: null, popping: null, runup: null } });
    await api.recompute(id, { height_m: 1.9 });
    expect(meta(id).onpitch.release).not.toBeNull();   // the same arm and moments: they stand
    await api.recompute(id, { bowling_arm: meta(id).arm === "right" ? "left" : "right" });
    expect(meta(id).onpitch.release).toBeNull(); expect(meta(id).onpitch.marks).toHaveLength(4);
  });
});

describe("two tabs", () => {
  it("an edit in one does not undo the analysis run again in the other", async () => {
    const A = await tab(), id = await upload(A, CLUB), B = await tab(), old = await B.get(id);
    await A.rerun(id, { slowmo_factor: 2 }); await done(A, id); await pause();
    const gen = meta(id).gen;
    await expect(B.patch(id, { pace })).rejects.toThrow(/another tab/);          // read off frames that are gone
    await B.patch(id, { name: "renamed" });
    expect(meta(id).gen).toBe(gen); expect(meta(id).options.slowmo_factor).toBe(2); expect(meta(id).name).toBe("renamed");
    expect(blobs(`${id}/${gen}f/`).length).toBeGreaterThan(0);
    expect(old.meta.id).toBe(id);
    expect((await B.get(id)).result.options.slowmo_factor).toBe(2);
    expect(B.frameUrl(id, old.result.frames.start)).toMatch(/^blob:/);
  });
  it("an edit in one shows, frames and all, after an edit in the other", async () => {
    const A = await tab(), id = await upload(A, CLUB), B = await tab(), r = (await B.get(id)).result;
    await A.recompute(id, { height_m: 1.9 });
    await B.recompute(id, { events: { br: at(r, "br") + 1 } });
    expect(meta(id).overrides.height_m).toBe(1.9); expect(meta(id).overrides.events.br).toBe(at(r, "br") + 1);
    expect(B.frameUrl(id, r.frames.start)).toMatch(/^blob:/); expect(B.meshUrl(id, "pose.bin")).toMatch(/^blob:/);
  });
});

describe("an analysis saved under older measuring rules", () => {
  const age = (id: string) => { const m = meta(id); delete m.engine_rev; m.score = 11; m.summary.score = 11; G.__db.result.get(id).coaching.score = 11; };
  it("comes up to date, card and all, the first time it is opened", async () => {
    const id = await upload(await tab(), CLUB), score = meta(id).score; age(id);
    const g = await (await tab()).get(id);
    expect(g.result.coaching.score).toBe(score); expect(g.meta.score).toBe(score);
  });
  it("is measured again before it is compared with today's in a player's trend", async () => {
    const api = await tab(), p = await api.createPlayer({ name: "A" }), ids: string[] = [];
    for (let i = 0; i < 2; i++) { const id = await upload(api, CLUB); await api.patch(id, { player_id: p.id }); ids.push(id); }
    age(ids[0]);
    const seen: number[] = [], t = await (await tab()).progress(p.id, (_d: number, of: number) => seen.push(of));
    expect(seen).toEqual([1]);
    expect(new Set(t.sessions.map((s: Any) => s.score)).size).toBe(1);
  });
  it("that cannot be measured again, with its arm a question today, is rated nowhere: page, list or trend", async () => {
    const api = await tab(), p = await api.createPlayer({ name: "A" }), id = await upload(api, joints("synthetic")); await api.patch(id, { player_id: p.id });
    const r = G.__db.result.get(id); expect(meta(id).score).not.toBeNull(); expect(r.coaching.strengths.length).toBeGreaterThan(0);
    age(id); delete r.bowling_arm.in_doubt; r.bowling_arm.confidence = 0.4; meta(id).arm_conf = 0.4; G.__db.stagea.delete(id);
    const page = await tab(), g = await page.get(id), rated = (ms: Any[]) => ms.filter((m) => m.rating !== "unrated" && m.value !== null);
    expect(g.result.coaching.score).toBeNull(); expect(rated(g.result.metrics)).toEqual([]); expect(g.result.coaching.strengths).toEqual([]);
    expect(g.meta.score).toBeNull(); expect((await page.list()).find((m: Any) => m.id === id).score).toBeNull();
    const t = await page.progress(p.id); expect(t.sessions[0].score).toBeNull(); expect(t.player.latest_score).toBeNull();
    expect(meta(id).score).toBe(11);   // (what was saved stays as it was)
  });
  it("says so when the key moments the user set no longer fit the new reading", async () => {
    const id = await upload(await tab(), CLUB), br = G.__db.result.get(id).events.br.frame;
    age(id); meta(id).overrides = { events: { ffc: br + 4 } };
    const g = await (await tab()).get(id);
    expect(g.result.coaching.score).toBe(11); expect(g.meta.notice).toMatch(/Reset to automatic/);
  });
});

describe("what rests on the arm, the release or the frame numbers", () => {
  const ball = { v: 1, kmh: 128, kmhSigma: 3, atX: null, releaseP: null, release: null };
  it("a ball tracked with no help goes when the arm is put right; one the user checked is to be checked again", async () => {
    const api = await tab(), id = await upload(api, NETS), r = (await api.get(id)).result as AnalysisResult;
    const other = r.bowling_arm.arm === "right" ? "left" : "right", arm = r.bowling_arm.arm;
    await api.recompute(id, { bowling_arm: arm });
    await api.patch(id, {}); meta(id).track = { ...ball, unchecked: true };
    let page = await tab();
    await page.recompute(id, { height_m: 1.7 }); expect(meta(id).track.kmh).toBe(128);   // nothing it rests on has changed
    await page.recompute(id, { bowling_arm: other }); expect(meta(id).track).toBeNull();
    await page.recompute(id, { bowling_arm: arm });
    meta(id).track = { ...ball }; page = await tab();
    await page.recompute(id, { events: { br: at(r, "br") + 6 } });
    expect(meta(id).track).toMatchObject({ kmh: 128, unchecked: true, recheck: true });
    await page.recompute(id, { events: { br: at(r, "br") + 5 } }); expect(meta(id).track?.kmh).toBe(128);   // (the user's own work is never thrown away)
    meta(id).track = { ...ball, unchecked: true, release: at(r, "br") }; page = await tab();   // its own release, not the analysis's
    await page.recompute(id, { events: { br: at(r, "br") + 3 } }); expect(meta(id).track?.kmh).toBe(128);
  });
  it("a frame the browser would not show counts as one the video skipped", async () => {
    const A = structuredClone(CLUB), clean = await upload(await tab(), CLUB), br = G.__db.result.get(clean).events.br.frame;
    const tips = (id: string) => G.__db.result.get(id).coaching.capture_tips.join(" ");
    expect(tips(clean)).not.toMatch(/skipped frames/);
    A.meta.not_shown = [br - 2];
    expect(tips(await upload(await tab(), A))).toMatch(/skipped frames/);
  });
  it("a clear swing with both wrists read on one spot is a release to confirm, not a clip without a delivery", async () => {
    const A = structuredClone(CLUB);   // (a right-arm bowler: the left arm is read on the right one throughout)
    for (const k of ["kp", "kp_s"]) for (const f of A[k]) { f[9] = [f[10][0] + 4, f[10][1] + 4]; f[7] = [f[8][0] + 4, f[8][1] + 4]; }
    const id = await upload(await tab(), A), r = G.__db.result.get(id) as Any;
    expect(r.events.br.confidence).toBeLessThanOrEqual(0.3); expect(r.bowling_arm.in_doubt).toBe(true);
    expect(r.looks_like_delivery).toBe(true);
  });
  it("another delivery is asked for by who it is, not by its number", async () => {
    const api = await tab(), id = await upload(api, CLUB), R = G.__db.result.get(id);
    const c = R.candidates[0], other = { ...c, track: 77, sweep: { ...c.sweep, peak_frame: c.sweep.peak_frame + 400 } };
    R.candidates = [c, other];
    let asked: Any = null; const run = models(CLUB);
    G.__analyse = (f: Any, o: Any, ...a: Any[]) => { asked = o; return (run as Any)(f, o, ...a); };
    const page = await tab();
    await page.rerun(id, { candidate: 1 }); await done(page, id);
    expect(asked.pick).toEqual({ shot: c.shot, track: 77, peak: c.sweep.peak_frame + 400 });
  });
  it("two cameras: a clip whose arm is a question gets no landing from the other one, and no ratings", async () => {
    const api = await tab(), a = await upload(api, CLUB), b = await upload(api, NETS);
    await api.pair(a, b);
    const r = G.__db.result.get(a); r.events.bfc.method = "timing_prior";
    const sure = await (await tab()).twoView(a, b); expect(sure.status).toBe("ok"); expect(sure.carried.side.bfc).toBeDefined(); expect(sure.view.armOpen).toEqual([]);
    r.bowling_arm = { ...r.bowling_arm, source: "auto", confidence: 0.3, in_doubt: true };
    const v = await (await tab()).twoView(a, b);
    expect(v.carried).toMatchObject({ side: {}, rear: {} }); expect(v.view.armOpen).toEqual(["side"]); expect(v.view.score).toBeNull();
    expect(v.view.rows.every((x: Any) => x.from === "rear")).toBe(true);
  });
  it("no ball is tracked with no help while the bowling arm is a question", async () => {
    const api = await tab(), id = await upload(api, NETS), { trackUnaided } = await import("../src/lib/autoball");
    const { api: facade } = await import("../src/api"), light = { meta: { id, view: "behind" }, video: new Blob([]), result: { ...G.__db.result.get(id), bowling_arm: { arm: "left", confidence: 0.2, source: "auto", in_doubt: true } } };
    (facade as Any).forTracking = async () => light;
    expect(await trackUnaided(id, [])).toEqual({ ok: false, why: "arm" });
  });
});
