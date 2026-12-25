/** An edit made on an analysis another tab has replaced stays refused until this tab has fetched the new one
 * (the set-up is datalayer.test.ts's: two imports of the data layer are two browser tabs). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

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
const CLUB = joints("club");
const tab = async () => { vi.resetModules(); return ((await import("../src/api.local")) as Any).api; };
const meta = (id: string) => G.__db.meta.get(id);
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

vi.setConfig({ testTimeout: 60000 });   // (stage B, for real, several times over)
beforeEach(() => { G.__db = {}; G.__full = null; });

describe("an analysis run again in another tab", () => {
  const redone = async () => {
    const A = await tab(), id = await upload(A, CLUB), B = await tab();
    await B.get(id);
    await A.rerun(id, { slowmo_factor: 2 }); await done(A, id); await pause();
    return { A, B, id };
  };
  it("keeps refusing edits made on the old one until the new one is fetched", async () => {
    const { B, id } = await redone();
    await B.status(id);                       // notices it, shows nothing
    await B.patch(id, { name: "renamed" });   // a name rests on no frame
    for (let i = 0; i < 2; i++) {
      await expect(B.patch(id, { pace })).rejects.toThrow(/another tab/);
      await expect(B.recompute(id, { height_m: 1.9 })).rejects.toThrow(/another tab/);
      await expect(B.reset(id)).rejects.toThrow(/another tab/);
    }
    expect(meta(id).name).toBe("renamed"); expect(meta(id).pace).toBeNull();
    await B.get(id);
    await B.patch(id, { pace }); await B.recompute(id, { height_m: 1.9 });
    expect(meta(id).overrides.height_m).toBe(1.9);
  });
  it("does not hold up a reloaded tab, tracking on the new result, or the tab that ran it", async () => {
    const { A, B, id } = await redone();
    await B.status(id); await B.forTracking(id); await B.patch(id, { pace });
    const C = await tab(); await C.patch(id, { pace });
    await A.get(id); await A.rerun(id, { slowmo_factor: 1 }); await done(A, id);
    await A.patch(id, { pace });
    expect(meta(id).pace).not.toBeNull();
  });
});
