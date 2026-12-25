/**
 * Seamly's data layer. Same interface the UI was built against (it used to call a FastAPI server), but
 * everything now runs in this browser: videos are analysed by the in-browser engine (src/engine) and
 * analyses/players are kept in IndexedDB. Nothing is uploaded anywhere.
 */
import type { AnalysisMeta, AnalysisResult, BowlingLogEntry, CreaseRecord, EventKey, Insights, Player, PlayerProgress, PaceRecord } from "./types";
import type { TrackRecord } from "./lib/tracker";
import { cleanOnPitch, type OnPitchRecord } from "./lib/onpitch";
import * as db from "./engine/store";
import { AnalysisError, backend, findPick, optionsFrom, type DeliveryPick, type Options } from "./engine/common";
import type { Overrides, StageA } from "./engine/pipeline";

// the pipeline (and ONNX Runtime with it) is only downloaded when an analysis or an edit runs. After a new
// release the old chunk no longer exists on the server, so a page opened before it can't load it: say so.
const engine = () => import("./engine/pipeline").catch((e) => {
  const stale = /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(String(e?.message ?? e));
  throw stale ? new AnalysisError("Seamly was updated while this page was open. Reload the page, then press Retry.") : e;
});
/** Start getting the analysis models ready (download if needed, then compile) before the user presses Analyse:
 *  called when a clip is chosen, and on opening the app once the models are already in this browser. On a returning
 *  visit that takes the wait for the models out of the analysis. Failures are left for the analysis itself to report. */
export function warmModels(): void {
  void engine().then((P) => P.loadModels()).catch(() => undefined);
}
import { insights as buildInsights } from "./engine/insights";
import { frameObj } from "./engine/body";
import { playerProgress, summarise } from "./engine/progress";
import { BACKUP_VERSION, FILE_NAME, decodeBackup, encodeBackup, type BackupAnalysis } from "./lib/backup";
import { creaseCall } from "./lib/crease";
import { cameraOf, sharedContacts, speedFix, syncOffset, twoView as fuseTwo, type SharedContacts, type SpeedFix, type TwoView } from "./lib/twoview";
import { isoDate, parseOvers } from "./lib/bowlingLog";
import { runupSpeed, type Runup } from "./lib/runup";
import { armInDoubt, holdForArm } from "./lib/shown";

type Meta = AnalysisMeta & {
  engine_rev?: string;
  overrides?: Overrides;
  summary?: ReturnType<typeof summarise>;
  /** what a re-analysis goes back to when it fails: the choices, and what was measured on top of the analysis */
  previous?: { options: Options; overrides: Overrides; on_top?: OnTop } | null;
  gen_new?: string | null;   // where the analysis now running puts its frames (cleared away if it is interrupted)
  input_type?: string;
  started?: number;
  finished?: number;
  gen?: string;     // storage generation of the frames + mesh ("" for imported samples); replaced atomically on re-analysis
  auto_events?: Partial<Record<EventKey, number>>;   // the frames detected automatically (before any marker edits)
  owner?: string;   // tab running/queueing the analysis
};

/** Where an analysis' original video is stored: its own, or the analysis it was split from (deliveries found in one video
 * share one stored copy). */
const inputKey = (id: string, m: Meta | undefined = metas.get(id)) => `${m?.source_id ?? id}/input`;
/** Measured by the user (or the app) on top of an analysis, on its frames: a new analysis starts without them. */
type OnTop = Pick<Meta, "pace" | "crease" | "track" | "onpitch">;
const onTop = (m: Meta): OnTop => ({ pace: m.pace ?? null, crease: m.crease ?? null, track: m.track ?? null, onpitch: m.onpitch ?? null });
type StoredPlayer = Omit<Player, "analyses" | "latest_score" | "last_analysis">;

/** How sure the bowling arm is (1 when the user set it), kept with the metadata so lists can mark a guess. */
const autoEvents = (r: AnalysisResult) =>
  Object.fromEntries(Object.entries(r.events).filter(([, e]) => e).map(([k, e]) => [k, e!.frame])) as Partial<Record<EventKey, number>>;
const armConf = (r: AnalysisResult) => (r.bowling_arm.source === "user" ? 1 : Math.round(r.bowling_arm.confidence * 100) / 100);

const now = () => Date.now() / 1000;

// Each tab holds a Web Lock for as long as it is open, so another tab can tell an analysis it is running apart from
// one that was interrupted by a reload.
const TAB = db.newId();
const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
if (locks) void locks.request(`seamly-tab-${TAB}`, () => new Promise<void>(() => undefined)).catch(() => undefined);

async function liveTabs(): Promise<Set<string>> {
  try {
    const q = await locks?.query();
    return new Set((q?.held ?? []).map((l) => l.name ?? ""));
  } catch {
    return new Set();
  }
}

// storage keys: frames and mesh live under the analysis' generation
const fkey = (id: string, gen: string | undefined, f: number) => `${id}/${gen ?? ""}f/${f}`;
const mkey = (id: string, gen: string | undefined, name: string) => `${id}/${gen ?? ""}${name}`;

// ---------------- metadata cache ----------------
const metas = new Map<string, Meta>();
let loaded: Promise<void> | null = null;

function loadAll(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      void db.persist();
      for (const m of await db.all<Meta>("meta")) metas.set(m.id, m);
      // an analysis can't survive a page reload (it runs in the page): put interrupted ones back in a usable state,
      // unless the tab that runs it is still open
      const live = await liveTabs();
      for (const m of metas.values()) {
        if (m.status !== "running" && m.status !== "queued") continue;
        if (m.owner && m.owner !== TAB && live.has(`seamly-tab-${m.owner}`)) continue;
        if (m.gen_new && m.gen_new !== m.gen) await db.delPrefix("blob", `${m.id}/${m.gen_new}`).catch(() => undefined);
        if (m.previous) {
          await writeMeta(m.id, { ...(m.previous.on_top ?? {}), gen_new: null, status: "done", progress: 1, stage: "done", stage_label: "Complete", options: m.previous.options,
            overrides: m.previous.overrides, previous: null, notice: "The re-analysis was interrupted (the page was closed or reloaded), so the previous result is kept." });
        } else {
          await writeMeta(m.id, { status: "failed", gen_new: null, error: "The analysis was interrupted because the page was closed or reloaded. Press Retry to run it again - keep this tab open until it finishes.", previous: null });
        }
      }
    })();
    loaded.catch(() => { loaded = null; });
  }
  return loaded;
}

/** Update an analysis' metadata (a no-op once it has been deleted). */
async function writeMeta(id: string, fields: Partial<Meta>, persist = true): Promise<Meta | undefined> {
  const cur = metas.get(id);
  if (!cur) return undefined;
  const m = { ...cur, ...fields, updated: now() } as Meta;
  metas.set(id, m);
  if (persist) await db.put("meta", id, m);
  return m;
}

/** Re-read an analysis another tab may have changed: each tab keeps its own copy of the metadata and writes it back
 * whole, so an edit made on an old copy would undo the other tab's work (after a re-analysis there, it pointed the
 * record at frames that no longer exist). True when the other tab analysed the video again: what this page shows, and
 * its frame numbers, are then the old analysis's. */
const writing = new Set<string>();   // (this tab is storing this one: its own copy is about to be the newest)
async function refresh(id: string): Promise<boolean> {
  const m = metas.get(id);
  if (!m || id === running || queue.includes(id) || writing.has(id)) return false;
  const fresh = await db.get<Meta>("meta", id);
  if (metas.get(id) !== m || writing.has(id)) return false;   // changed here while it was being read
  if (!fresh) { metas.delete(id); forget(id); dropUrls(id); return false; }
  if (!((fresh.updated ?? 0) > (m.updated ?? 0))) return false;
  metas.set(id, fresh);
  if (fresh.status !== "done") return false;
  const open = results.has(id), redone = (fresh.gen ?? "") !== (m.gen ?? "");
  forget(id);
  if (redone) dropUrls(id);
  // (a page showing it goes on needing its frames, its mesh and its exports)
  if (open) { const r = await loadStored(id); if (r) await loadFiles(id, r); }
  return redone;
}

/** Let go of an analysis's result, mesh and exports (its frames' addresses stay: dropUrls). */
function forget(id: string) {
  results.delete(id); meshBufs.delete(id); stale.delete(id);
  for (const [k, u] of urls) if (k.startsWith(`${id}/`) && !k.startsWith(`${id}/f/`) && k !== `${id}/input`) { URL.revokeObjectURL(u); urls.delete(k); }
  for (const [k, u] of objCache) if (k.startsWith(`${id}/`)) { URL.revokeObjectURL(u); objCache.delete(k); }
}
/** The storage generation of each analysis as this tab last handed it over to be shown or tracked. */
const shown = new Map<string, string>();
/** Whether an edit made here would rest on an analysis another tab has replaced: noticed just now, or noticed earlier
 * (by a status check, a rename, a refused edit) and the new one not fetched since. */
async function outdated(id: string): Promise<boolean> {
  const redone = await refresh(id), m = metas.get(id), had = shown.get(id);
  return redone || (!!m && had !== undefined && had !== (m.gen ?? ""));
}
const REDONE = "This video was analysed again in another tab. Reload the page to see the new analysis before changing it.";

const PUBLIC = ["id", "name", "created", "updated", "status", "progress", "stage", "stage_label", "error", "score", "grade", "view", "arm",
  "thumb_frame", "options", "timing_s", "elapsed", "size_mb", "notice", "suggest", "player_id", "input_type", "arm_conf", "pace", "crease", "track", "onpitch", "source_id", "pair", "angled"] as const;

/** The bowling arm of a stored analysis is still a question for the user (its ball is then not tracked with no help). */
const doubtful = (m: Meta) => m.arm_conf != null && armInDoubt({ bowling_arm: { confidence: m.arm_conf, source: m.arm_conf === 1 ? "user" : "auto" }, view: { view: m.summary?.view ?? m.view } } as unknown as AnalysisResult);
/** An analysis's card and summary as the lists and trends show them: with its arm still a question, no score and no
 * ratings, as on its page (lib/shown.holdForArm). One saved before the arm was asked about carries them in its record. */
function held(m: Meta): Meta {
  if (m.status !== "done" || !doubtful(m)) return m;
  const s = m.summary;
  return { ...m, score: null, grade: null, summary: s && { ...s, score: null, grade: null, top: null, close: undefined,
    metrics: Object.fromEntries(Object.entries(s.metrics ?? {}).map(([k, x]) => [k, { ...x, rating: "unrated", reliability: "estimate" }])) } } as Meta;
}

function pub(m: Meta): AnalysisMeta {
  const out = {} as Record<string, unknown>;
  const shown = held(m) as unknown as Record<string, unknown>;
  for (const k of PUBLIC) out[k] = shown[k] ?? null;
  if (m.status === "queued") out.queue_position = queue.indexOf(m.id) + (running ? 1 : 0);
  return out as unknown as AnalysisMeta;
}

function requireMeta(id: string): Meta {
  const m = metas.get(id);
  if (!m) throw new Error("This analysis isn't in this browser. Seamly keeps analyses on the device that made them (nothing is uploaded), so a link only opens there — to share one, use its PDF report.");
  return m;
}

function requireEditable(id: string): Meta {
  const m = requireMeta(id);
  if (m.status !== "done") {
    throw new Error(m.status === "queued" || m.status === "running" ? "This analysis isn't finished yet." : "This analysis has no result to edit. Retry it first.");
  }
  return m;
}

// ---------------- object URLs for frames, mesh, video, exports ----------------
const urls = new Map<string, string>();
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

function setUrl(key: string, blob: Blob) {
  const old = urls.get(key);
  if (old) URL.revokeObjectURL(old);
  urls.set(key, URL.createObjectURL(blob));
}

function dropUrls(id: string) {
  for (const [k, u] of urls) if (k.startsWith(`${id}/`)) { URL.revokeObjectURL(u); urls.delete(k); }
}

async function loadThumb(m: Meta) {
  if (m.status !== "done" || m.thumb_frame === null || m.thumb_frame === undefined) return;
  const key = `${m.id}/f/${m.thumb_frame}`;
  if (urls.has(key)) return;
  const b = await db.get<Blob>("blob", fkey(m.id, m.gen, m.thumb_frame));
  if (b) setUrl(key, b);
}

/** Make every file of a finished analysis addressable by a synchronous URL. */
async function loadFiles(id: string, result: AnalysisResult) {
  const gen = metas.get(id)?.gen;
  const need: Promise<void>[] = [];
  for (let f = result.frames.start; f < result.frames.end; f++) {
    const key = `${id}/f/${f}`;
    if (urls.has(key)) continue;
    need.push(db.get<Blob>("blob", fkey(id, gen, f)).then((b) => { if (b) setUrl(key, b); }));
  }
  for (const name of ["mesh_rest.bin", "pose.bin", "input"]) {
    const key = `${id}/${name}`;
    if (urls.has(key)) continue;
    need.push(db.get<Blob>("blob", name === "input" ? inputKey(id) : mkey(id, gen, name)).then((b) => { if (b) setUrl(key, b); }));
  }
  await Promise.all(need);
  setUrl(`${id}/export.json`, exportJson(id, result));
  setUrl(`${id}/export.csv`, new Blob([seriesCsv(result)], { type: "text/csv" }));
  urls.delete(`${id}/obj`);
}

/** The "Full analysis" export: the analysis, plus the ball speed and the no-ball check when they were made on this clip. */
function exportJson(id: string, r: AnalysisResult): Blob {
  const m = metas.get(id);
  // with what was measured on top of the analysis: the ball's speed, the crease check, the bowler on the pitch in
  // metres (each figure as [value, doubt]) and the ball's tracked flight
  return new Blob([JSON.stringify({ ...r, ...(m?.pace ? { pace: m.pace } : {}), ...(m?.crease ? { crease: m.crease } : {}),
    ...(m?.onpitch ? { on_pitch: m.onpitch } : {}), ...(m?.track ? { ball_track: m.track } : {}) })], { type: "application/json" });
}

function seriesCsv(r: AnalysisResult): string {
  const series = (r as unknown as { series: Record<string, (number | null)[]> }).series;
  const keys = Object.keys(series);
  // say where each column comes from: measured on the video (2D) or the 3D reconstruction (an estimate, and in some
  // camera views far off: the app only rates the plane each view sees)
  const head = keys.map((k) => (k.endsWith("_2d") ? `${k.slice(0, -3)}_video` : `${k}_3d`) + (k.endsWith("_pct") ? "" : "_deg"));
  const rows = [["frame", "time_s", ...head].join(",")];
  r.frames.times.forEach((t, i) => rows.push([r.frames.start + i, t, ...keys.map((k) => series[k][i] ?? "")].join(",")));
  return rows.join("\r\n") + "\r\n";
}

const objCache = new Map<string, string>();
function objFor(id: string, frame: number): string {
  const key = `${id}/${frame}`;
  if (objCache.has(key)) return objCache.get(key)!;
  const bufs = meshBufs.get(id), r = results.get(id);
  if (!bufs || !r) return BLANK;
  const txt = frameObj(bufs.rest, bufs.pose, r.mesh, frame - r.frames.start).replace("BowlNet", "Seamly");
  const u = URL.createObjectURL(new Blob([txt], { type: "text/plain" }));
  objCache.set(key, u);
  return u;
}

const results = new Map<string, AnalysisResult>();
const meshBufs = new Map<string, { rest: ArrayBuffer; pose: ArrayBuffer }>();

/** The revision of the measuring rules (stage B). A saved analysis worked out under an older one is worked out again
 * from its stored joints the next time it is opened (about a second, no models run), keeping the user's own edits:
 * without this a clip analysed before a fix kept showing the old answer for ever (a right-arm bowler saved as
 * left-arm went on being replayed with the ball in the wrong hand after the rule was fixed). Raise it with any change
 * to what stage B reports. */
export const ENGINE_REV = "2026-12-25b";
const refreshing = new Map<string, Promise<void>>(), stale = new Set<string>();
async function refreshStale(id: string): Promise<void> {
  const m = metas.get(id);
  if (!m || m.status !== "done" || m.engine_rev === ENGINE_REV || stale.has(id)) return;
  let p = refreshing.get(id);
  if (!p) {
    p = serial(id, async () => {
      const cur = metas.get(id);
      if (!cur || cur.status !== "done" || cur.engine_rev === ENGINE_REV) return;
      try { await applyEdit(id, (cur.overrides ?? {}) as Overrides); }
      catch (e) {
        stale.add(id);   // the saved result stands as it is
        // its working data is gone or unreadable: nothing to be done. But when the new rules refuse the user's own markers
        // (they fitted the old reading only), the old answer must not go on standing there without a word
        if (e instanceof AnalysisError && Object.keys(cur.overrides?.events ?? {}).length && await db.get("stagea", id).catch(() => undefined)) {
          await writeMeta(id, { notice: "Seamly's measuring rules have improved since this was analysed, but the key moments you set don't fit the new reading, so the old result is still shown. Press \"Reset to automatic\" under the video to measure it again." });
        }
      }
    }).finally(() => refreshing.delete(id));
    refreshing.set(id, p);
  }
  await p;
}

const viewed = new Set<string>();   // opened on a page of this tab
/** The same for work that goes through many analyses: one that was not open is not kept in memory. */
async function refreshOnly(id: string): Promise<void> {
  if (metas.get(id)?.engine_rev === ENGINE_REV) return;
  await refreshStale(id);
  if (viewed.has(id)) return;
  const gaveUp = stale.has(id);
  forget(id);
  if (gaveUp) stale.add(id);
}

async function loadResult(id: string): Promise<AnalysisResult | undefined> {
  viewed.add(id);
  if (results.has(id) && (metas.get(id)?.engine_rev === ENGINE_REV || stale.has(id))) return results.get(id);
  if (!results.has(id)) await loadStored(id);
  await refreshStale(id);
  return results.get(id);
}

async function loadStored(id: string): Promise<AnalysisResult | undefined> {
  if (results.has(id)) return results.get(id);
  const kept = await db.get<AnalysisResult>("result", id);
  // (one saved before the arm was asked about, and never measured again since, still has its ratings: held back here)
  const r = kept && holdForArm(kept);
  if (r) {
    results.set(id, r);
    const gen = metas.get(id)?.gen;
    const [rest, pose] = await Promise.all([db.get<Blob>("blob", mkey(id, gen, "mesh_rest.bin")), db.get<Blob>("blob", mkey(id, gen, "pose.bin"))]);
    if (rest && pose) meshBufs.set(id, { rest: await rest.arrayBuffer(), pose: await pose.arrayBuffer() });
  }
  return r;
}

// ---------------- job queue (one analysis at a time, in this tab) ----------------
const queue: string[] = [];
let running: string | null = null;

function submit(id: string) {
  if (!queue.includes(id)) queue.push(id);
  void pump();
}

async function pump() {
  if (running || !queue.length) return;
  running = queue.shift()!;
  try {
    await runJob(running);
  } catch (e) {
    console.error("analysis job crashed", e);
  } finally {
    running = null;
    void pump();
  }
}

/** A listed delivery by when and where the arm swings (engine/common DeliveryPick). */
const pickOf = (c: { shot: number; track: number; sweep?: { peak_frame: number } | null }): DeliveryPick | undefined =>
  (c.sweep && Number.isFinite(c.sweep.peak_frame) ? { shot: c.shot, track: c.track, peak: c.sweep.peak_frame } : undefined);

function describeRerun(m: Meta, prev: { options: Options }): string {
  const nw = Number(m.options?.slowmo_factor ?? 1), old = Number(prev.options?.slowmo_factor ?? 1);
  if (nw !== old) return nw === 1 ? " in real time" : ` at ${nw}x slow motion`;
  return (m.options as unknown as Options | null)?.candidate !== null && (m.options as unknown as Options | null)?.candidate !== undefined ? " of the other delivery" : "";
}

async function runJob(id: string) {
  const meta = metas.get(id);
  if (!meta) return;
  const prev = meta.previous ?? null;
  const t0 = performance.now();
  let lastWrite = 0;
  // the new frames and mesh go under a fresh generation; the previous result stays intact until the commit below
  const gen = `g${Date.now().toString(36)}/`;
  const oldGen = meta.gen ?? "";
  try {
    await writeMeta(id, { gen_new: gen, status: "running", progress: 0, stage: "probe", stage_label: "Loading models & reading video", started: now(), notice: null, owner: TAB });
    const file = await db.get<Blob>("blob", inputKey(id, meta));
    if (!file) throw new AnalysisError("The original video is no longer stored in this browser. Analyse it again from the start.");
    const P = await engine();
    const overrides = (meta.overrides ?? {}) as Overrides;
    const run = async () => {
      // display frames are written in batches while the clip is read (240 fps windows are hundreds of frames)
      let batch: [string, unknown][] = [];
      const writes: Promise<void>[] = [];
      const onFrame = (f: number, b: Blob) => {
        batch.push([fkey(id, gen, f), b]);
        if (batch.length >= 24) { writes.push(db.putMany("blob", batch)); batch = []; }
      };
      const out = await P.analyseVideo(file, (meta.options ?? {}) as Partial<Options>, (p) => {
        const t = performance.now();
        const persist = t - lastWrite > 1500;
        if (persist) lastWrite = t;
        void writeMeta(id, { status: "running", progress: p.progress, stage: p.stage, stage_label: p.detail || p.label, elapsed: p.elapsed }, persist);
      }, undefined, onFrame);
      if (batch.length) writes.push(db.putMany("blob", batch));
      await Promise.all(writes);
      return out;
    };
    let A;
    try {
      A = await run();
    } catch (e) {
      // a GPU backend can fail at run time (device lost, driver limits): retry once on WebAssembly
      // (full storage is not the graphics card's doing: running it all again, slowly, fills up at the same place)
      if (/storage is full/i.test(String((e as Error | undefined)?.message))) throw new AnalysisError((e as Error).message);
      if (e instanceof AnalysisError || backend() !== "webgpu") throw e;
      console.warn("WebGPU analysis failed; retrying on WebAssembly", e);
      P.useWasmOnly();
      A = await run();
    }
    const B = await P.stageB(A.stageA, await withAgeStature(meta, overrides)), mesh = B.mesh, result = holdForArm(B.result);
    result.timing_s = Math.round((performance.now() - t0) / 100) / 10;
    await db.putMany("blob", [[mkey(id, gen, "mesh_rest.bin"), new Blob([mesh.rest])], [mkey(id, gen, "pose.bin"), new Blob([mesh.pose])]]);
    const c = result.coaching;
    const cur = metas.get(id);
    if (!cur) throw new AnalysisError("This analysis was deleted.");
    const at = A.stageA.meta.options.candidate;   // (where the delivery asked for is in today's list)
    const done = { ...cur, ...(cur.options && at !== undefined ? { options: { ...cur.options, candidate: at } } : {}), status: "done", progress: 1, stage: "done", stage_label: "Complete", finished: now(), score: c.score, grade: c.grade,
      view: result.view.view, angled: !!result.view.oblique, arm: result.bowling_arm.arm, arm_conf: armConf(result), auto_events: overrides.events ? undefined : autoEvents(result),
      thumb_frame: result.events.br.frame, timing_s: result.timing_s,
      summary: summarise(result), error: null, previous: null, suggest: null, elapsed: result.timing_s, gen, gen_new: null, overrides, engine_rev: ENGINE_REV, updated: now() } as Meta;
    // one transaction: stage A, result and the metadata pointing at the new generation commit together
    await db.write(["stagea", "result", "meta"], (st) => { st.stagea.put(A.stageA, id); st.result.put(result, id); st.meta.put(done, id); });
    metas.set(id, done);
    if (shown.has(id)) shown.set(id, gen);   // (run again here: the page follows it and fetches the result)
    dropUrls(id);
    for (const k of [...objCache.keys()]) if (k.startsWith(`${id}/`)) objCache.delete(k);
    results.set(id, result);
    meshBufs.set(id, mesh);
    if (oldGen !== gen) {
      void db.delPrefix("blob", `${id}/${oldGen}f/`).catch(() => undefined);
      void db.del("blob", mkey(id, oldGen, "mesh_rest.bin")).catch(() => undefined);
      void db.del("blob", mkey(id, oldGen, "pose.bin")).catch(() => undefined);
    }
  } catch (e) {
    console.error("analysis failed", e);
    void db.delPrefix("blob", `${id}/${gen}`).catch(() => undefined);
    const err = e as Error | undefined;
    const known = e instanceof AnalysisError;
    const msg = known ? (e as AnalysisError).message
      : `Unexpected error while analysing this video (${err?.name || "Error"}${err?.message ? `: ${err.message}` : ""}). Please try another clip or retry.`;
    if (prev) {
      await writeMeta(id, { status: "done", progress: 1, stage: "done", stage_label: "Complete", finished: now(), error: null, options: prev.options as unknown as AnalysisMeta["options"],
        overrides: prev.overrides, ...(prev.on_top ?? {}), gen_new: null, previous: null, notice: `The re-analysis${describeRerun(meta, prev)} didn't work, so the previous result is kept. ${msg}` });
    } else {
      await writeMeta(id, { status: "failed", error: msg, finished: now(), previous: null, gen_new: null,
        suggest: known && Object.keys((e as AnalysisError).suggest).length ? (e as AnalysisError).suggest : null });
    }
  }
}

// typical stature (m) for each age group, assumed when no height is entered (adults keep the engine's 1.80 m)
const AGE_STATURE: Record<string, number> = { u11: 1.38, u13: 1.49, u15: 1.61, u17: 1.7, u19: 1.75 };

/** Stage-B overrides plus the analysis' player's stature when none was entered for the clip itself: the height in
 * their profile (an entered height, so it counts as measured), else the typical height for their age group. */
async function withAgeStature(meta: Meta, overrides: Overrides): Promise<Overrides> {
  const p = meta.player_id ? await db.get<StoredPlayer>("player", meta.player_id).catch(() => undefined) : undefined;
  if (!p) return overrides;
  if (p.height_cm && overrides.height_m == null && !meta.options?.height_m) return { ...overrides, height_m: p.height_cm / 100 };
  const h = AGE_STATURE[p.age_group];
  return h ? { ...overrides, default_height_m: h } : overrides;
}

// ---------------- stage B edits ----------------
async function applyEdit(id: string, overrides: Overrides, latest?: EventKey[]) {
  const meta = requireEditable(id);
  const A = await db.get<StageA>("stagea", id);
  if (!A) throw new Error("This analysis can't be edited any more (its working data is missing). Re-analyse it.");
  const { stageB } = await engine();
  const B = await stageB(A, await withAgeStature(meta, latest?.length ? { ...overrides, latest_events: latest } : overrides)), mesh = B.mesh, result = holdForArm(B.result);
  const before = results.get(id) ?? await db.get<AnalysisResult>("result", id);
  result.timing_s = meta.timing_s;
  const c = result.coaching;
  const cur = metas.get(id);
  if (!cur) throw new Error("This analysis was deleted.");
  const m = { ...cur, overrides, engine_rev: ENGINE_REV, score: c.score, grade: c.grade, notice: null, summary: summarise(result), arm: result.bowling_arm.arm, arm_conf: armConf(result),
    view: result.view.view, angled: !!result.view.oblique, thumb_frame: result.events.br.frame, updated: now(), crease: recheckCrease(cur.crease, result),
    onpitch: before && sameDelivery(before, result) ? cur.onpitch : marksOnly(cur.onpitch), track: before ? trackAfter(cur.track, before, result) : cur.track,
    // (with nothing set by hand, this is what the app finds by itself under today's rules)
    ...(!Object.keys(overrides.events ?? {}).length && !overrides.bowling_arm && !overrides.view ? { auto_events: autoEvents(result) }
      // (found under older rules: a marker put on one of those frames is the user's own choice, not "back to automatic")
      : cur.engine_rev !== ENGINE_REV ? { auto_events: undefined } : {}) } as Meta;
  // result, mesh and metadata commit together, so they can never disagree
  writing.add(id);
  try { await db.write(["result", "blob", "meta"], (st) => {
    st.result.put(result, id);
    st.blob.put(new Blob([mesh.rest]), mkey(id, cur.gen, "mesh_rest.bin"));
    st.blob.put(new Blob([mesh.pose]), mkey(id, cur.gen, "pose.bin"));
    st.meta.put(m, id);
  }); metas.set(id, m); } finally { writing.delete(id); }
  results.set(id, result);
  meshBufs.set(id, mesh);
  for (const k of [...objCache.keys()]) if (k.startsWith(`${id}/`)) objCache.delete(k);
  setUrl(`${id}/mesh_rest.bin`, new Blob([mesh.rest]));
  setUrl(`${id}/pose.bin`, new Blob([mesh.pose]));
  setUrl(`${id}/export.json`, exportJson(id, result));
  setUrl(`${id}/export.csv`, new Blob([seriesCsv(result)], { type: "text/csv" }));
  return { meta: pub(m), result: result as AnalysisResult };
}

/** The same arm, release and front-foot landing: what the figures measured on the pitch were measured from. */
const sameDelivery = (a: AnalysisResult, b: Pick<AnalysisResult, "bowling_arm" | "events">) =>
  a.bowling_arm.arm === b.bowling_arm.arm && a.events.br?.frame === b.events.br?.frame && a.events.ffc?.frame === b.events.ffc?.frame;
/** A kept ball track after the arm or the release was changed under it. It starts at the analysis's release and hand unless
 * the user (or the ball) placed its own release, so its speed is that of another delivery: one nobody looked at goes, and
 * one the user had checked is to be looked at again (opening it fits it afresh). */
function trackAfter(t: TrackRecord | null | undefined, a: AnalysisResult, b: Pick<AnalysisResult, "bowling_arm" | "events">): TrackRecord | null {
  if (!t) return null;
  const arm = a.bowling_arm.arm !== b.bowling_arm.arm, br = a.events.br?.frame !== b.events.br?.frame;
  if (!arm && !(br && (t.release ?? null) === null)) return t;
  return t.unchecked && !t.recheck ? null : { ...t, unchecked: true, recheck: true };
}
/** The user's marks on the pitch without the figures measured from another arm or release (measured again when the view is
 * opened). Marks the app found by itself go too: it looks again. */
function marksOnly(o: OnPitchRecord | null | undefined): OnPitchRecord | null {
  if (!o || o.auto) return null;
  return { ...o, release: null, releaseSigma: null, releaseFrame: null, front: null, back: null, stride: null, stature: null, popping: null, runup: null };
}

// edits run one at a time per analysis (quick successive marker drags must not drop each other)
const editChain = new Map<string, Promise<unknown>>();
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const p = (editChain.get(id) ?? Promise.resolve()).then(fn, fn);
  editChain.set(id, p.catch(() => undefined));
  return p;
}

// ---------------- players ----------------
const AGE_GROUPS = ["u11", "u13", "u15", "u17", "u19", "adult"];
const STYLES = ["fast", "medium", "spin"];
const ARMS = ["auto", "right", "left"];

function cleanPlayer(f: Partial<Player>): Partial<StoredPlayer> {
  const out: Partial<StoredPlayer> = {};
  if (typeof f.name === "string" && f.name.trim()) out.name = f.name.trim().slice(0, 60);
  if (f.age_group && AGE_GROUPS.includes(f.age_group)) out.age_group = f.age_group;
  if (f.style && STYLES.includes(f.style)) out.style = f.style;
  if (f.arm && ARMS.includes(f.arm)) out.arm = f.arm;
  if ("height_cm" in f) {
    const h = f.height_cm;
    out.height_cm = typeof h === "number" && h >= 120 && h <= 230 ? h : null;
  }
  return out;
}

/** A valid bowling-log entry, or null. Balls 1–360 (60 overs); dates as YYYY-MM-DD, not in the future. Older entries
 *  saved overs as a number; those are read in cricket notation (4.3 = 4 overs and 3 balls). */
function cleanLog(e: { id?: unknown; date?: unknown; balls?: unknown; overs?: unknown; kind?: unknown } | null | undefined): BowlingLogEntry | null {
  const tomorrow = isoDate(new Date(Date.now() + 86400000));   // a day's slack for time zones
  const date = typeof e?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && !Number.isNaN(Date.parse(e.date)) && e.date <= tomorrow ? e.date : null;
  const balls = typeof e?.balls === "number" ? Math.round(e.balls) : e?.overs !== undefined ? parseOvers(String(e.overs)) : null;
  const kind = e?.kind === "match" || e?.kind === "nets" || e?.kind === "training" ? e.kind : null;
  if (!date || !kind || balls === null || !(balls > 0 && balls <= 360)) return null;
  return { id: typeof e?.id === "string" && /^[0-9a-z]{4,40}$/i.test(e.id) ? e.id : "", date, balls, kind };
}

function playerOut(p: StoredPlayer): Player {
  if (p.log?.some((x) => typeof (x as { balls?: unknown }).balls !== "number")) {
    p = { ...p, log: p.log.map(cleanLog).filter((x): x is BowlingLogEntry => !!x) };
  }
  const mine = [...metas.values()].filter((m) => m.player_id === p.id && m.status === "done").sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  const last = mine[mine.length - 1];
  return { ...p, analyses: mine.length, latest_score: last ? held(last).score ?? null : null, last_analysis: last ? last.created : null } as Player;
}

async function requirePlayer(pid: string): Promise<StoredPlayer> {
  const p = await db.get<StoredPlayer>("player", pid);
  if (!p) throw new Error("This player isn't in this browser. Player profiles are kept on the device where they were created.");
  return p;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** A ball-speed record as stored, or null if it isn't a valid one (from the page or a restored file). */
function cleanPace(p: unknown): PaceRecord | null {
  const q = p as PaceRecord | null;
  if (!q || !(isNum(q.release) && isNum(q.arrival) && isNum(q.kmh) && isNum(q.lo) && isNum(q.hi) && (q.target === "crease" || q.target === "stumps")
    && (q.pitch === undefined || q.pitch === null || isNum(q.pitch)))) return null;
  return { release: q.release, arrival: q.arrival, target: q.target, bounced: !!q.bounced || isNum(q.pitch), pitch: isNum(q.pitch) ? q.pitch : null,
    kmh: q.kmh, lo: q.lo, hi: q.hi };
}
/** A no-ball check as stored, or null if it isn't a valid one. */
/** A kept ball track (lib/tracker.ts TrackRecord): the right shape and finite numbers, or nothing. */
function cleanTrack(t: unknown): TrackRecord | null {
  const r = t as TrackRecord;
  const pt = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && Number.isFinite(v));
  if (!r || r.v !== 1 || !(r.w > 0) || !(r.h > 0) || !Number.isInteger(r.markFrame)) return null;
  if (!Array.isArray(r.marks) || r.marks.length < 4 || r.marks.length > 40 || !r.marks.every((m) => (m.end === "bowler" || m.end === "batter") && typeof m.kind === "string" && pt(m.px))) return null;
  if (!Array.isArray(r.sightings) || r.sightings.length < 4 || r.sightings.length > 400 || !r.sightings.every((s) => Number.isInteger(s.frame) && pt(s.px) && (s.shadow == null || pt(s.shadow)))) return null;
  if (!Array.isArray(r.shifts) || r.shifts.length > 1000 || !r.shifts.every((s) => Array.isArray(s) && s.length === 4 && s.every((v) => typeof v === "number" && Number.isFinite(v)))) return null;
  if (r.upright != null && !(Number.isInteger(r.upright.frame) && pt(r.upright.foot) && pt(r.upright.tip))) return null;
  if (!Number.isFinite(r.kmh) || !(r.kmh > 20 && r.kmh < 200)) return null;
  return {
    v: 1, w: r.w, h: r.h, markFrame: r.markFrame, marks: r.marks.map((m) => ({ end: m.end, kind: m.kind, px: [m.px[0], m.px[1]] })), upright: r.upright ?? null,
    sightings: r.sightings.map((s) => ({ frame: s.frame, px: [s.px[0], s.px[1]], shadow: s.shadow ? [s.shadow[0], s.shadow[1]] : null, auto: s.auto !== false })),
    shifts: r.shifts.map((s) => [s[0], s[1], s[2], s[3]]), kmh: r.kmh, kmhSigma: Number(r.kmhSigma) || 0,
    length: typeof r.length === "number" ? r.length : null, line: typeof r.line === "number" ? r.line : null, swing: Number(r.swing) || 0,
    deviation: typeof r.deviation === "number" ? r.deviation : null, height: typeof r.height === "number" ? r.height : null,
    ...(typeof r.atX === "number" && Number.isFinite(r.atX) ? { atX: r.atX } : r.atX === null ? { atX: null } : {}),
    hitting: r.hitting === "hitting" || r.hitting === "missing" || r.hitting === "close" ? r.hitting : null, rmsPx: Number(r.rmsPx) || 0,
    measured: Array.isArray(r.measured) && (r.measured.length === 4 || r.measured.length === 5) && r.measured.every((v) => typeof v === "number" && Number.isFinite(v)) ? r.measured.slice() : null,
    release: Number.isInteger(r.release) ? r.release : null, releaseSigma: typeof r.releaseSigma === "number" && r.releaseSigma > 0 ? r.releaseSigma : null,
    // (left out when the file has none, so it is worked out once from the kept sightings: progress())
    ...(Array.isArray(r.releaseP) && r.releaseP.length === 3 && r.releaseP.every((v) => typeof v === "number" && Number.isFinite(v)) ? { releaseP: r.releaseP.slice() } : r.releaseP === null ? { releaseP: null } : {}),
    ...(r.unchecked === true ? { unchecked: true } : {}),
    ...(r.recheck === true ? { recheck: true } : {}),
    ...(Array.isArray(r.sure) && r.sure.length === 2 ? { sure: [r.sure[0] === true, r.sure[1] === true] as [boolean, boolean] } : {}),
  };
}
function cleanCrease(c: unknown): CreaseRecord | null {
  const q = c as CreaseRecord | null;
  const pt = (v: unknown) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
  if (!q || !(pt(q.line?.a) && pt(q.line?.b) && isNum(q.frame) && isNum(q.behind_cm) && isNum(q.band_cm) && ["legal", "no_ball", "close"].includes(q.verdict))) return null;
  return { line: { a: [q.line.a[0], q.line.a[1]], b: [q.line.b[0], q.line.b[1]] }, frame: Math.round(q.frame), behind_cm: q.behind_cm, band_cm: q.band_cm, verdict: q.verdict };
}
/** Two cameras: a clip measured again with the other camera's foot contacts, kept while the page is open (a re-measure
 * takes seconds on a phone, and the same clip, settings and contacts give the same result). Keyed by the clip, when it
 * last changed and the exact settings used; the oldest go first. */
const remeasured = new Map<string, AnalysisResult>();
const REMEASURED_MAX = 6;

/** The no-ball check made again on a recomputed analysis (height, markers, view): gone if it no longer applies. */
function recheckCrease(c: CreaseRecord | null | undefined, r: AnalysisResult): CreaseRecord | null {
  if (!c || r.view.view !== "side_on" || r.view.oblique) return null;
  const call = creaseCall(r, c.frame, c.line);
  return call ? { ...c, behind_cm: Math.round(call.behindCm * 10) / 10, band_cm: Math.round(call.bandCm * 10) / 10, verdict: call.verdict } : null;
}

function newMeta(id: string, name: string, size: number, opts: Partial<Options>, playerId: string | null, type: string): Meta {
  const t = now();
  return { id, name: name.slice(0, 80), created: t, updated: t, status: "queued", progress: 0, stage: null, stage_label: null, error: null,
    score: null, grade: null, view: null, arm: null, thumb_frame: null, options: optionsFrom(opts) as unknown as AnalysisMeta["options"],
    timing_s: null, elapsed: null, size_mb: Math.round((size / 1e6) * 100) / 100, notice: null, suggest: null, player_id: playerId,
    input_type: type, owner: TAB } as Meta;
}

const ALLOWED = [".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"];

/** Container signature check (instant), so a renamed photo or document is refused before anything is stored. */
async function looksLikeVideo(file: Blob): Promise<boolean> {
  try {
    const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const ascii = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
    if (ascii(4, 4) === "ftyp" || ["moov", "mdat", "wide", "free", "skip"].includes(ascii(4, 4))) return true;   // MP4 / MOV / 3GP
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true;                         // WebM / MKV (EBML)
    if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "AVI ") return true;                                          // AVI
    return false;
  } catch {
    return true;   // can't read the header: let the decoder decide
  }
}

export const SAMPLES = {
  club: { url: `${import.meta.env.BASE_URL}samples/club-side-on.mp4`, dir: `${import.meta.env.BASE_URL}samples/club/`, id: "c1ab5a3d1e01",
    name: "Example: club match, side-on" },
  synthetic: { url: `${import.meta.env.BASE_URL}samples/synthetic-side-on.mp4`, dir: `${import.meta.env.BASE_URL}samples/synthetic/`, id: "5e7a5a3d1e02",
    name: "Example: 3D test bowler, 60 fps" },
  // real clips under licences that allow them to be shown here (credits: SAMPLE_CREDITS, the footer, the README)
  clubFront: { url: `${import.meta.env.BASE_URL}samples/club-front-on.mp4`, dir: `${import.meta.env.BASE_URL}samples/club-front/`, id: "c1ab5a3d1e03",
    name: "Example: club match, from in front" },
  netsBehind: { url: `${import.meta.env.BASE_URL}samples/nets-behind-60fps.mp4`, dir: `${import.meta.env.BASE_URL}samples/nets-behind/`, id: "9e755a3d1e06",
    name: "Example: nets, from behind, 60 fps" },
  // a rendered delivery with a known ball (backend/tools/synth_delivery.py), with its ball already tracked
  trackedBall: { url: `${import.meta.env.BASE_URL}samples/tracked-ball-60fps.mp4`, dir: `${import.meta.env.BASE_URL}samples/tracked-ball/`, id: "ba115a3d1e07",
    name: "Example: tracked test ball, 60 fps" },
};

export type SampleName = keyof typeof SAMPLES;
// bump when the bundled sample analyses are regenerated, so a browser that imported an older copy gets the new one
const SAMPLE_VERSION = 19;

/** A link to one of the built-in examples opens anywhere: import it on first use (the ids are fixed). */
const sampleImports = new Map<string, Promise<unknown>>();   // the report asks for an analysis and its insights at once
async function ensureSample(id: string): Promise<void> {
  const which = (Object.keys(SAMPLES) as SampleName[]).find((k) => SAMPLES[k].id === id);
  if (!which || metas.has(id)) return;
  if (!sampleImports.has(id)) sampleImports.set(id, importSample(which).finally(() => sampleImports.delete(id)));
  await sampleImports.get(id);
}

/** Import a precomputed sample analysis (opens instantly: no models to download). */
async function importSample(which: SampleName): Promise<string> {
  const s = SAMPLES[which];
  const have = metas.get(s.id) as (Meta & { sample_version?: number }) | undefined;
  if (have && have.status === "done" && have.sample_version === SAMPLE_VERSION) return s.id;
  const get = async (path: string) => {
    const r = await fetch(s.dir + path);
    if (!r.ok) throw new Error("Couldn't load the sample analysis. Check your connection and try again.");
    return r;
  };
  const bundle = await (await get("bundle.json")).json() as { meta: Partial<Meta>; result: AnalysisResult; stagea: StageA };
  const r = bundle.result;
  const frames: number[] = [];
  for (let f = r.frames.start; f < r.frames.end; f++) frames.push(f);
  const blobs = await Promise.all(frames.map((f) => get(`f/${f}.jpg`).then((x) => x.blob())));
  const [rest, pose] = await Promise.all([get("mesh_rest.bin").then((x) => x.blob()), get("pose.bin").then((x) => x.blob())]);
  const video = await fetch(s.url).then((x) => (x.ok ? x.blob() : null)).catch(() => null);
  const entries: [string, unknown][] = frames.map((f, i) => [`${s.id}/f/${f}`, blobs[i]]);
  entries.push([`${s.id}/mesh_rest.bin`, rest], [`${s.id}/pose.bin`, pose]);
  if (video) entries.push([`${s.id}/input`, video]);
  if (have) await db.delPrefix("blob", `${s.id}/`);   // an older copy of this sample (other frame numbers)
  await db.putMany("blob", entries);
  await db.put("stagea", s.id, bundle.stagea);
  await db.put("result", s.id, r);
  const t = now();
  const m = { ...newMeta(s.id, s.name, video?.size ?? 0, (bundle.meta.options ?? {}) as Partial<Options>, null, "video/mp4"),
    ...bundle.meta, id: s.id, name: s.name, created: t, updated: t, status: "done", progress: 1, stage: "done", stage_label: "Complete",
    error: null, notice: null, player_id: have?.player_id ?? null, gen: "", sample_version: SAMPLE_VERSION, arm_conf: armConf(r),
    auto_events: bundle.meta.overrides?.events ? undefined : autoEvents(r) } as Meta;
  metas.set(s.id, m);
  await db.put("meta", s.id, m);
  results.delete(s.id); meshBufs.delete(s.id); dropUrls(s.id);
  for (const k of [...objCache.keys()]) if (k.startsWith(`${s.id}/`)) objCache.delete(k);
  return s.id;
}

// ---------------- backup / restore ----------------
const SAMPLE_IDS = new Set<string>(Object.values(SAMPLES).map((s) => s.id));
const ID = /^[0-9a-z_-]{4,40}$/i;

/** One file with every finished analysis (the bundled samples excepted: any browser can open those) and every player;
 * or, given a player, only that player and their analyses (a file a player sends to a coach). */
async function backup(includeVideos: boolean, playerId?: string): Promise<{ blob: Blob; analyses: number; players: number }> {
  await loadAll();
  const players = (await db.all<StoredPlayer>("player")).filter((p) => !playerId || p.id === playerId);
  if (playerId && !players.length) throw new Error("Unknown player.");
  const analyses: BackupAnalysis[] = [];
  const files: Blob[][] = [];
  const done = [...metas.values()].filter((m) => m.status === "done" && !SAMPLE_IDS.has(m.id) && (!playerId || m.player_id === playerId))
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  for (const m of done) {
    const [result, stagea] = await Promise.all([db.get<AnalysisResult>("result", m.id), db.get<StageA>("stagea", m.id)]);
    if (!result || !stagea) continue;
    const named: [string, Blob][] = (await db.entriesWithPrefix<Blob>("blob", `${m.id}/${m.gen ?? ""}f/`))
      .map(([k, b]) => [`f/${k.slice(k.lastIndexOf("/") + 1)}`, b]);
    for (const name of ["mesh_rest.bin", "pose.bin"]) {
      const b = await db.get<Blob>("blob", mkey(m.id, m.gen, name));
      if (b) named.push([name, b]);
    }
    if (includeVideos) {
      const v = await db.get<Blob>("blob", inputKey(m.id, m));
      if (v) named.push(["input", v]);
    }
    // what only means something in this browser stays out: the running tab, the storage generation, a pending re-run,
    // the link to a shared video
    const { owner: _owner, gen: _gen, previous: _previous, source_id: _source, ...meta } = m;
    analyses.push({ meta, result, stagea, files: named.map(([name, b]) => ({ name, size: b.size, type: b.type })) });
    files.push(named.map(([, b]) => b));
  }
  const blob = encodeBackup({ app: "seamly", version: BACKUP_VERSION, created: now(), players: players as unknown as Record<string, unknown>[], analyses }, files);
  return { blob, analyses: analyses.length, players: players.length };
}

/** Add the analyses and players of a backup file. Ones already in this browser are kept as they are. */
async function restore(file: Blob): Promise<{ analyses: number; players: number; skipped: number; videos: number }> {
  await loadAll();
  const { header, files } = await decodeBackup(file);
  const free = await db.freeSpace();
  if (free !== null && free < file.size + 50e6) throw new Error("Your browser is short of storage space for this backup. Delete some analyses first, or make the backup without videos.");
  const have = new Set((await db.all<StoredPlayer>("player")).map((p) => p.id));
  let players = 0, analyses = 0, skipped = 0, videos = 0;
  for (const raw of header.players) {
    const p = raw as unknown as StoredPlayer;
    if (typeof p?.id !== "string" || !ID.test(p.id) || have.has(p.id)) continue;
    const clean = cleanPlayer(p as unknown as Partial<Player>);
    if (!clean.name) continue;
    const log = (Array.isArray(p.log) ? p.log : []).map(cleanLog).filter((x): x is BowlingLogEntry => !!x).map((x) => ({ ...x, id: x.id || db.newId() }));
    await db.put("player", p.id, { age_group: "adult", style: "fast", arm: "auto", height_cm: null, ...clean, id: p.id, created: Number(p.created) || now(), log });
    have.add(p.id);
    players++;
  }
  for (let i = 0; i < header.analyses.length; i++) {
    const a = header.analyses[i];
    const m = a?.meta as unknown as Meta | undefined;
    const r = a?.result as AnalysisResult | undefined;
    const valid = m && typeof m.id === "string" && ID.test(m.id) && r && typeof r.frames?.start === "number" && typeof r.frames?.end === "number" && r.events && a.stagea;
    if (!valid) { skipped++; continue; }
    if (metas.has(m.id)) {
      // already here: only fill in the original video if this copy lacks it (a backup made without videos)
      const j = a.files.findIndex((f) => f?.name === "input");
      if (j >= 0 && !(await db.get<Blob>("blob", `${m.id}/input`))) {
        await db.put("blob", `${m.id}/input`, files[i][j]);
        dropUrls(m.id);
        videos++;
      }
      skipped++;
      continue;
    }
    const entries = a.files.map((f, j) => [f?.name, files[i][j]] as const).filter(([name]) => typeof name === "string" && FILE_NAME.test(name));
    const meta = { ...m, status: "done", progress: 1, stage: "done", stage_label: "Complete", error: null, gen: "", owner: undefined, previous: null, source_id: undefined,
      pace: cleanPace(m.pace), crease: cleanCrease(m.crease), track: cleanTrack(m.track), onpitch: cleanOnPitch(m.onpitch), pair: typeof m.pair === "string" && ID.test(m.pair) ? m.pair : null,
      player_id: m.player_id && have.has(m.player_id) ? m.player_id : null, size_mb: m.size_mb ?? null, arm_conf: m.arm_conf ?? armConf(r) } as Meta;
    await db.write(["blob", "stagea", "result", "meta"], (st) => {
      for (const [name, b] of entries) st.blob.put(b, `${m.id}/${name}`);
      st.stagea.put(a.stagea, m.id);
      st.result.put(r, m.id);
      st.meta.put(meta, m.id);
    });
    metas.set(m.id, meta); shown.delete(m.id);
    analyses++;
  }
  return { analyses, players, skipped, videos };
}

export const api = {
  health: async () => ({ ok: true, device: backend() ?? "browser", missing_models: [] as string[] }),
  list: async (): Promise<AnalysisMeta[]> => {
    await loadAll();
    const ms = [...metas.values()].sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    await Promise.all(ms.map(loadThumb));
    return ms.map(pub);
  },
  get: async (id: string): Promise<{ meta: AnalysisMeta; result?: AnalysisResult }> => {
    await loadAll();
    await ensureSample(id);
    await refresh(id);
    const m = requireMeta(id);
    if (m.status === "done") {
      const r = await loadResult(id);
      if (r) {
        await loadFiles(id, r);
        shown.set(id, m.gen ?? "");
        return { meta: pub(requireMeta(id)), result: r };   // (loading it may have measured it again)
      }
    }
    return { meta: pub(requireMeta(id)) };
  },
  status: async (id: string) => { await loadAll(); await refresh(id); return pub(requireMeta(id)); },
  /** A finished analysis's result and video and nothing else, read straight from the store and not kept in memory:
   * for work that goes through many analyses in a row (lib/autoball.ts). */
  forTracking: async (id: string): Promise<{ meta: AnalysisMeta; result: AnalysisResult; video: Blob } | null> => {
    await loadAll();
    await refreshOnly(id);   // (one saved under older rules may have the ball in the other hand)
    const m = metas.get(id);
    if (!m || m.status !== "done") return null;
    const result = results.get(id) ?? await db.get<AnalysisResult>("result", id), video = await db.get<Blob>("blob", inputKey(id));
    if (!result || !video) return null;
    shown.set(id, m.gen ?? "");   // (what is tracked next is read off this one, whatever a page showed before)
    return { meta: pub(m), result, video };
  },
  remove: (id: string) => serial(id, async () => {
    await loadAll();
    await refresh(id);
    const m = requireMeta(id);
    if (m.status === "running") throw new Error("Can't delete while the analysis is running");
    const qi = queue.indexOf(id);
    if (qi >= 0) queue.splice(qi, 1);
    metas.delete(id); results.delete(id); meshBufs.delete(id); dropUrls(id);
    // the other camera of a pair stays, unpaired
    if (m.pair && metas.get(m.pair)?.pair === id) await writeMeta(m.pair, { pair: null });
    // a video other deliveries were split from stays while any of them is kept; a shared one goes with the last of them
    const src = m.source_id ?? id;
    const stillUsed = [...metas.values()].some((x) => (x.source_id ?? x.id) === src);
    await db.write(["meta", "result", "stagea", "blob"], (st) => {
      st.meta.delete(id); st.result.delete(id); st.stagea.delete(id);
      if (stillUsed && src === id) {
        st.blob.delete(IDBKeyRange.bound(`${id}/`, `${id}/input`, false, true));
        st.blob.delete(IDBKeyRange.bound(`${id}/input`, `${id}/\uffff`, true, false));
      } else st.blob.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
      if (!stillUsed && src !== id) st.blob.delete(`${src}/input`);
    });
    return { deleted: id };
  }),
  recompute: (id: string, body: { events?: Partial<Record<EventKey, number | null>>; bowling_arm?: string; height_m?: number; view?: string; slowmo_factor?: number; gender?: number }) =>
    serial(id, async () => {
      await loadAll();
      if (await outdated(id)) throw new Error(REDONE);
      const meta = requireEditable(id);
      const over: Overrides = {};
      if (body.events) over.events = body.events;
      if (body.bowling_arm) over.bowling_arm = body.bowling_arm as Overrides["bowling_arm"];
      if (body.height_m !== undefined && body.height_m !== null) {
        if (!(body.height_m >= 1.2 && body.height_m <= 2.3)) throw new Error("Height must be between 120 and 230 cm.");
        over.height_m = body.height_m;
      }
      if (body.view) over.view = body.view as Overrides["view"];
      if (body.gender !== undefined) over.gender = body.gender;
      if (body.slowmo_factor !== undefined && Math.abs(body.slowmo_factor - Number(meta.options?.slowmo_factor ?? 1)) > 1e-6) {
        throw new Error("Changing the clip speed needs a re-analysis (it changes the analysis window). Use rerun with slowmo_factor.");
      }
      const prev = meta.overrides ?? {};
      const merged: Overrides = { ...prev, ...over };
      if (over.events) {
        const ev = { ...(prev.events ?? {}), ...over.events };
        const auto = meta.auto_events ?? {};
        const set = Object.entries(ev).filter(([k, v]) => ["bfc", "ffc", "uah", "br", "ft"].includes(k) && v !== null && v !== undefined);
        // Markers all back on the frames found automatically are no longer edits. Only all of them, with the arm and view as
        // found too: moving the release moves the landing by itself, and putting the landing back where the app first had
        // it is then a correction like any other (it used to be dropped, and the page blamed the order of the delivery).
        const plain = !merged.bowling_arm && !merged.view && set.every(([k, v]) => auto[k as EventKey] === v);
        merged.events = plain ? {} : Object.fromEntries(set);
      }
      return applyEdit(id, merged, Object.keys(over.events ?? {}) as EventKey[]);
    }),
  reset: (id: string, eventsOnly = false) => serial(id, async () => {
    await loadAll();
    if (await outdated(id)) throw new Error(REDONE);
    const meta = requireEditable(id);
    const keep: Overrides = eventsOnly ? Object.fromEntries(Object.entries(meta.overrides ?? {}).filter(([k]) => k !== "events")) : {};
    return applyEdit(id, keep);
  }),
  rerun: (id: string, body: { candidate?: number; bowling_arm?: string; height_m?: number; slowmo_factor?: number }) => serial(id, async () => {
    await loadAll();
    await refresh(id);
    const meta = requireMeta(id);
    if (meta.status === "queued" || meta.status === "running") throw new Error("Analysis is already running");
    if (!(await db.get<Blob>("blob", inputKey(id, meta)))) {
      throw new Error("This analysis was restored from a backup made without its video, so it can't be re-analysed here. Marker and settings corrections still work.");
    }
    // corrections made in Settings (height, bowling arm) carry over; event markers belong to the old window
    const prev = meta.overrides ?? {};
    const oldOpts = (meta.options ?? {}) as unknown as Options;
    const carried: Partial<Options> = {};
    if (prev.bowling_arm) carried.bowling_arm = prev.bowling_arm;
    if (prev.height_m) carried.height_m = prev.height_m;
    const req = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== null));
    const opts: Partial<Options> = { ...oldOpts, ...carried, ...req };
    if ("slowmo_factor" in req && req.slowmo_factor !== oldOpts.slowmo_factor && !("candidate" in req)) opts.candidate = null;
    // the number says who only in the list it was chosen from, this analysis's: they are looked for by when and where
    // they swing the arm (the list made this time may be in another order, or leave them out)
    const listed = opts.candidate == null ? undefined : (results.get(id) ?? await db.get<AnalysisResult>("result", id))?.candidates?.[opts.candidate];
    opts.pick = listed ? pickOf(listed) : opts.candidate == null ? undefined : oldOpts.pick;
    const keep: Overrides = prev.gender !== undefined ? { gender: prev.gender } : {};
    if (prev.view && !("candidate" in req)) keep.view = prev.view;   // the camera is where the user said, at any clip speed
    const previous = meta.status === "done" ? { options: oldOpts, overrides: prev, on_top: onTop(meta) } : null;
    // a saved ball speed was timed on the old analysis' frames (and clip speed): it has to be measured again
    await writeMeta(id, { options: optionsFrom(opts) as unknown as AnalysisMeta["options"], overrides: keep, error: null, previous, status: "queued", progress: 0, stage: null, suggest: null, owner: TAB, pace: null, crease: null, track: null, onpitch: null });
    submit(id);
    return { id };
  }),
  /** The video holds several deliveries (a nets session, a montage): analyse each one not yet analysed as its own
   * analysis, sharing this one's stored video. The deliveries are the ones the analysis listed, in the same order. */
  analyseOthers: async (id: string): Promise<string[]> => {
    await loadAll();
    const m = requireMeta(id);
    const r = m.status === "done" ? await loadResult(id) : undefined;
    if (!r) throw new Error("This analysis isn't finished yet.");
    if (SAMPLE_IDS.has(id)) throw new Error("The examples hold one delivery each.");
    if (!(await db.get<Blob>("blob", inputKey(id, m)))) throw new Error("The original video isn't stored in this browser, so its other deliveries can't be analysed here.");
    const src = m.source_id ?? id;
    const family = [...metas.values()].filter((x) => (x.source_id ?? x.id) === src);
    // which of them are analysed: by the delivery each one followed, not its number (their lists can differ)
    const inList = r.candidates.map((c) => ({ shot: c.shot, track: c.track, peak: c.sweep?.peak_frame ?? null })), taken = new Set<number>();
    for (const x of family) {
      const o = x.options as unknown as Options | null, b = x.id === id ? r : await db.get<AnalysisResult>("result", x.id);
      const p = (b?.bowler ? pickOf({ shot: b.bowler.shot, track: b.bowler.track, sweep: b.bowler.score?.sweep }) : undefined) ?? o?.pick;
      const i = p ? findPick(inList, p, r.video.fps) : -1;
      taken.add(i >= 0 ? i : p ? -1 : o?.candidate ?? 0);
    }
    const base = (metas.get(src)?.name ?? m.name).replace(/ · ball \d+$/, "");
    // the choices made at upload (arm, height, clip speed) apply to the whole video; corrections made on one delivery don't
    const opts = { ...((m.options ?? {}) as unknown as Options) };
    // numbered in the order they were bowled (the list itself is ordered by how clearly each was seen)
    const order = r.candidates.map((c, i) => [c.first, i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
    const ids: string[] = [];
    for (let i = 0; i < r.candidates.length; i++) {
      if (taken.has(i)) continue;
      const nid = db.newId();
      const nm = { ...newMeta(nid, `${base} · ball ${order.indexOf(i) + 1}`, 0, { ...opts, candidate: i, pick: pickOf(r.candidates[i]) }, m.player_id ?? null, m.input_type ?? "video/mp4"),
        source_id: src, size_mb: m.size_mb } as Meta;
      metas.set(nid, nm);
      await db.put("meta", nid, nm);
      submit(nid);
      ids.push(nid);
    }
    return ids;
  },
  /** Pair two analyses of the same ball from two cameras (b null: unpair). Either may still be analysing. */
  pair: async (a: string, b: string | null): Promise<AnalysisMeta> => {
    await loadAll();
    const ma = requireMeta(a);
    const drop = async (x: string, keep: string | null) => {
      const old = metas.get(x)?.pair;
      if (old && old !== keep && metas.get(old)?.pair === x) await writeMeta(old, { pair: null });
    };
    if (b === null) {
      await drop(a, null);
      return pub((await writeMeta(a, { pair: null })) ?? ma);
    }
    if (a === b) throw new Error("Pair this clip with another clip of the same ball.");
    requireMeta(b);
    if (SAMPLE_IDS.has(a) || SAMPLE_IDS.has(b)) throw new Error("The examples can't be paired.");
    await drop(a, b);
    await drop(b, a);
    await writeMeta(b, { pair: a });
    return pub((await writeMeta(a, { pair: b })) ?? ma);
  },
  /** Both cameras of a pair together: each clip's analysis, the contacts carried between them (each clip re-measured
   * with them, in memory: nothing stored changes) and the fused measurements, score, coaching and back-health screen. */
  twoView: async (a: string, b: string): Promise<
    | { status: "pending" | "failed" | "missing" | "unpaired"; metas: AnalysisMeta[] }
    | { status: "views"; metas: AnalysisMeta[]; message: string; speed: { id: string; fix: SpeedFix } | null }
    | { status: "ok"; side: { id: string; meta: AnalysisMeta; result: AnalysisResult; stored: AnalysisResult }; rear: { id: string; meta: AnalysisMeta; result: AnalysisResult; stored: AnalysisResult };
        view: TwoView; carried: SharedContacts; fallback: boolean }> => {
    await loadAll();
    if (!metas.has(a) || !metas.has(b)) return { status: "missing", metas: [a, b].filter((x) => metas.has(x)).map((x) => pub(metas.get(x)!)) };
    if (metas.get(a)!.pair !== b || metas.get(b)!.pair !== a) return { status: "unpaired", metas: [pub(metas.get(a)!), pub(metas.get(b)!)] };
    await Promise.all([refresh(a), refresh(b)]);
    const ma = requireMeta(a), mb = requireMeta(b);
    if (ma.status === "failed" || mb.status === "failed") return { status: "failed", metas: [pub(ma), pub(mb)] };
    if (ma.status !== "done" || mb.status !== "done") return { status: "pending", metas: [pub(ma), pub(mb)] };
    const [ra, rb] = await Promise.all([loadResult(a), loadResult(b)]);
    if (!ra || !rb) return { status: "pending", metas: [pub(ma), pub(mb)] };
    await Promise.all([loadFiles(a, ra), loadFiles(b, rb)]);   // both clips' frames, for the players
    const ca = cameraOf(ra), cb = cameraOf(rb);
    if (!ca || !cb || ca === cb) {
      const what = (c: typeof ca, r: AnalysisResult) => (!c ? (r.view.oblique ? "angled" : "unclear") : c === "side" ? "side-on" : "from behind or in front");
      // a clip at the wrong clip speed can read as angled: if one is side-on and the other behind or in front (at an
      // angle or not), say so, with the fix
      let speed: { id: string; fix: SpeedFix } | null = null;
      const sideOf = (r: AnalysisResult) => r.view.view === "side_on", rearOf = (r: AnalysisResult) => r.view.view === "behind" || r.view.view === "front_on";
      const pairAs = sideOf(ra) && rearOf(rb) ? ([ra, rb, a, b] as const) : sideOf(rb) && rearOf(ra) ? ([rb, ra, b, a] as const) : null;
      if (pairAs) {
        const fix = speedFix(pairAs[0], pairAs[1]);
        if (fix) speed = { id: fix.cam === "side" ? pairAs[2] : pairAs[3], fix };
      }
      return { status: "views", metas: [pub(ma), pub(mb)], speed, message: ca && ca === cb
        ? `Both clips are ${what(ca, ra)}. Pair a side-on clip with one filmed from behind (or in front of) the bowler.`
        : `One clip is ${what(ca, ra)} and the other ${what(cb, rb)}: pairing needs one square side-on clip and one square from behind or in front. If a view was read wrongly, correct it in Detection & settings.` };
    }
    const [sid, rid] = ca === "side" ? [a, b] : [b, a];
    let side = ca === "side" ? ra : rb, rear = ca === "side" ? rb : ra;
    // lined up by both clips' movement (or at their releases), then contacts are carried at the same moment; not while
    // one clip's clip speed looks wrong (its clock is off, so "the same moment" would be a different one)
    const sync = syncOffset(side, rear);
    const speed = speedFix(side, rear);
    // (nor while a clip's bowling arm is a question: which foot is the front one rests on it)
    const carried: SharedContacts = speed || armInDoubt(side) || armInDoubt(rear) ? { side: {}, rear: {}, from: {} } : sharedContacts(side, rear, sync.offset);
    // each clip that receives a contact is measured again with it, as a fixed marker; only contacts that were applied
    // are reported, and a re-measure that fails or reads the camera differently is set aside
    const applied: SharedContacts = { side: {}, rear: {}, from: carried.from };
    let fallback = false;
    const remeasure = async (id: string, r: AnalysisResult, cam: "side" | "rear") => {
      const set = carried[cam];
      if (!Object.keys(set).length) return r;
      const m = metas.get(id)!;
      const over: Overrides = { ...(m.overrides ?? {}), events: { ...(m.overrides?.events ?? {}), ...set } };
      try {
        const input = await withAgeStature(m, over);
        const key = `${id}|${m.updated}|${JSON.stringify(input)}`;
        let nr = remeasured.get(key);
        if (!nr) {
          const A = await db.get<StageA>("stagea", id);
          if (!A) { fallback = true; return r; }
          const { stageB } = await engine();
          nr = holdForArm((await stageB(A, input)).result as AnalysisResult);
          remeasured.set(key, nr);
          while (remeasured.size > REMEASURED_MAX) remeasured.delete(remeasured.keys().next().value!);
        }
        if (cameraOf(nr) !== cam) { fallback = true; return r; }
        applied[cam] = set;
        return nr;
      } catch (e) {
        console.warn("two cameras: re-measuring with the other camera's contacts failed", e);
        fallback = true;
        return r;
      }
    };
    const original = { side, rear };
    side = await remeasure(sid, side, "side");
    rear = await remeasure(rid, rear, "rear");
    const pidOf = metas.get(sid)?.player_id ?? metas.get(rid)?.player_id ?? null;
    const player = pidOf ? await db.get<StoredPlayer>("player", pidOf).catch(() => undefined) : undefined;
    // `stored`: the analysis as saved, which the stored body mesh belongs to (the 3D view uses it)
    return { status: "ok", side: { id: sid, meta: pub(metas.get(sid)!), result: side, stored: original.side }, rear: { id: rid, meta: pub(metas.get(rid)!), result: rear, stored: original.rear },
      view: fuseTwo(side, rear, player ?? null, original, sync, applied, speed), carried: applied, fallback };
  },
  /** See a sample analysis right away (precomputed). */
  demo: async (which: SampleName = "club") => {
    await loadAll();
    return { id: await importSample(which) };
  },
  /** Run the in-browser analysis on a bundled sample clip (downloads the models the first time). */
  analyseSample: async (which: SampleName = "club") => {
    await loadAll();
    const s = SAMPLES[which];
    const res = await fetch(s.url);
    if (!res.ok) throw new Error("Couldn't load the sample clip.");
    const blob = await res.blob();
    const id = db.newId();
    await db.put("blob", `${id}/input`, blob);
    const m = newMeta(id, s.name.replace("Example:", "Example clip:"), blob.size, { bowling_arm: "auto", height_m: which === "synthetic" ? 1.8 : null, slowmo_factor: 1 }, null, "video/mp4");
    metas.set(id, m);
    await db.put("meta", id, m);
    submit(id);
    return { id };
  },
  patch: async (id: string, body: { name?: string; player_id?: string | null; pace?: PaceRecord | null; crease?: CreaseRecord | null; track?: TrackRecord | null; onpitch?: OnPitchRecord | null }) => {
    await loadAll();
    // (what was measured on the frames of an analysis that has been replaced since doesn't belong to the new one)
    if (await outdated(id) && (body.pace || body.crease || body.track || body.onpitch)) throw new Error(REDONE);
    requireMeta(id);
    const f: Partial<Meta> = {};
    if ("crease" in body) {
      f.crease = body.crease ? cleanCrease(body.crease) : null;
      if (body.crease && !f.crease) throw new Error("That crease check isn't valid.");
    }
    if ("onpitch" in body) {
      f.onpitch = body.onpitch ? cleanOnPitch(body.onpitch) : null;
      if (body.onpitch && !f.onpitch) throw new Error("Those pitch marks aren't valid.");
    }
    if ("track" in body) {
      f.track = body.track ? cleanTrack(body.track) : null;
      if (body.track && !f.track) throw new Error("That ball track isn't valid.");
    }
    if ("pace" in body) {
      f.pace = body.pace ? cleanPace(body.pace) : null;
      if (body.pace && !f.pace) throw new Error("That ball-speed measurement isn't valid.");
    }
    if (typeof body.name === "string" && body.name.trim()) f.name = body.name.trim().slice(0, 80);
    if ("player_id" in body) {
      if (body.player_id) await requirePlayer(body.player_id).catch(() => { throw new Error("Unknown player."); });
      f.player_id = body.player_id ?? null;
    }
    const out = pub((Object.keys(f).length ? await writeMeta(id, f) : undefined) ?? requireMeta(id));
    const r = results.get(id);
    if (("pace" in body || "crease" in body || "onpitch" in body || "track" in body) && r) setUrl(`${id}/export.json`, exportJson(id, r));
    return out;
  },
  /** Run-up speed at back-foot contact (side-on clips with the last strides in view), from the stored camera motion. */
  runup: async (id: string): Promise<Runup | null> => {
    await loadAll();
    const m = requireMeta(id);
    const r = m.status === "done" ? await loadResult(id) : undefined;
    const A = await db.get<StageA>("stagea", id).catch(() => undefined);
    return r ? runupSpeed(r, (A as unknown as { motions?: number[][][] } | undefined)?.motions ?? null) : null;
  },
  insights: async (id: string): Promise<Insights> => {
    await loadAll();
    await ensureSample(id);
    const m = requireMeta(id);
    const r = m.status === "done" ? await loadResult(id) : undefined;
    if (!r) throw new Error("This analysis isn't finished yet.");
    const player = m.player_id ? await db.get<StoredPlayer>("player", m.player_id) : null;
    return buildInsights(r, player ?? null) as unknown as Insights;
  },
  players: async (): Promise<Player[]> => {
    await loadAll();
    const ps = (await db.all<StoredPlayer>("player")).sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
    return ps.map(playerOut);
  },
  createPlayer: async (body: Partial<Player>): Promise<Player> => {
    await loadAll();
    const f = cleanPlayer(body);
    if (!f.name) throw new Error("A player needs a name.");
    const p = { id: db.newId(), created: now(), age_group: "adult", style: "fast", arm: "auto", height_cm: null, ...f } as StoredPlayer;
    await db.put("player", p.id, p);
    return playerOut(p);
  },
  updatePlayer: async (pid: string, body: Partial<Player>): Promise<Player> => {
    await loadAll();
    const before = await requirePlayer(pid);
    const p = { ...before, ...cleanPlayer(body) };
    await db.put("player", pid, p);
    // a new height (or age group, which sets the assumed height) rescales this player's analyses that have no height
    // of their own: redo their measurements with it
    if (p.height_cm !== before.height_cm || p.age_group !== before.age_group) {
      const mine = [...metas.values()].filter((m) => m.player_id === pid && m.status === "done" && !m.options?.height_m && !m.overrides?.height_m);
      // read the overrides when the queued recompute runs: an edit queued before it may have changed them
      await Promise.all(mine.map((m) => serial(m.id, () => applyEdit(m.id, metas.get(m.id)?.overrides ?? {})).catch(() => undefined)));
    }
    return playerOut(p);
  },
  /** Record a day's bowling for a player (matches, club nets, training): kept with their profile. */
  addLog: async (pid: string, e: { date: string; overs: string; kind: string }): Promise<Player> => {
    await loadAll();
    const p = await requirePlayer(pid);
    if (parseOvers(e.overs) === null) throw new Error("Enter overs the cricket way: 4 for four overs, 4.3 for four overs and three balls.");
    if (e.date > isoDate(new Date(Date.now() + 86400000))) throw new Error("That date is in the future: log bowling once it has happened.");
    const entry = cleanLog({ date: e.date, overs: e.overs, kind: e.kind });
    if (!entry) throw new Error("Enter the date and how many overs were bowled (up to 60).");
    entry.id = db.newId();
    const log = [entry, ...(p.log ?? [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 400);
    const next = { ...p, log };
    await db.put("player", pid, next);
    return playerOut(next);
  },
  removeLog: async (pid: string, entryId: string): Promise<Player> => {
    await loadAll();
    const p = await requirePlayer(pid);
    const next = { ...p, log: (p.log ?? []).filter((x) => x.id !== entryId) };
    await db.put("player", pid, next);
    return playerOut(next);
  },
  removePlayer: async (pid: string) => {
    await loadAll();
    await requirePlayer(pid);
    for (const m of metas.values()) if (m.player_id === pid) await writeMeta(m.id, { player_id: null });
    await db.del("player", pid);
    return { deleted: pid };
  },
  progress: async (pid: string, onOlder?: (done: number, of: number) => void): Promise<PlayerProgress> => {
    await loadAll();
    const p = await requirePlayer(pid);
    // deliveries measured under older rules are measured again first (a second or two each, once): a trend across two
    // sets of rules shows the rules changing, not the bowler
    const older = [...metas.values()].filter((m) => m.player_id === pid && m.status === "done" && m.engine_rev !== ENGINE_REV && !stale.has(m.id));
    for (const [i, m] of older.entries()) { onOlder?.(i, older.length); await refreshOnly(m.id); }
    const mine = [...metas.values()].filter((m) => m.player_id === pid);
    // ball speeds, oldest first: timed over the pitch (lib/pace.ts), or from the tracked flight when the ball was
    // tracked and not timed (with the ± the tracker shows)
    const pace = mine.filter((m) => m.status === "done" && (m.pace || m.track)).sort((a, b) => a.created - b.created)
      .map((m) => m.pace ? { id: m.id, created: m.created, kmh: m.pace.kmh, lo: m.pace.lo, hi: m.pace.hi }
        : { id: m.id, created: m.created, kmh: m.track!.kmh, lo: m.track!.kmh - m.track!.kmhSigma, hi: m.track!.kmh + m.track!.kmhSigma });
    // every ball whose flight was tracked: where it pitched, on what line and how fast (lib/pitchmap.ts)
    // tracks kept before the ball's place at the stumps was: worked out once from the kept sightings, and kept
    const old = mine.filter((m) => m.status === "done" && m.track && (m.track.atX === undefined || m.track.releaseP === undefined));
    if (old.length) {
      const T = await import("./lib/tracker");
      for (const m of old) {
        let atX: number | null = null, releaseP: number[] | null = null;
        try {
          // (read straight from the store: loadResult would keep every old result and its mesh in memory)
          const r = results.get(m.id) ?? await db.get<AnalysisResult>("result", m.id), fr = r ? T.fromRecord(m.track!, r) : null;
          atX = fr?.tracked.stumps ? Math.round(fr.tracked.stumps.x.value * 100) / 100 : null;
          releaseP = fr ? fr.tracked.release.p.map((v) => Math.round(v * 1000) / 1000) : null;
        } catch { continue; /* tried again next time */ }
        const cur = metas.get(m.id);
        if (!cur?.track) continue;
        const next = { ...cur, track: { ...cur.track, atX: cur.track.atX !== undefined ? cur.track.atX : atX, releaseP: cur.track.releaseP !== undefined ? cur.track.releaseP : releaseP } } as Meta;
        metas.set(m.id, next); m.track = next.track;
        await db.put("meta", m.id, next);
      }
    }
    const balls = mine.filter((m) => m.status === "done" && m.track).sort((a, b) => a.created - b.created)
      .map((m) => ({ id: m.id, created: m.created, name: m.name, kmh: m.track!.kmh, kmhSigma: m.track!.kmhSigma, length: m.track!.length, line: m.track!.line,
        height: m.track!.height, atX: m.track!.atX ?? null, release: m.track!.releaseP ? [m.track!.releaseP[0], m.track!.releaseP[1]] as [number, number] : null, hitting: m.track!.hitting, swing: m.track!.swing, deviation: m.track!.deviation, ...(m.track!.sure ? { sure: m.track!.sure } : {}), ...(m.track!.unchecked ? { unchecked: true } : {}) }));
    // deliveries the ball could be tracked on but has not been: not filmed from the side
    const untracked = mine.filter((m) => m.status === "done" && !m.track && m.summary?.view && m.summary.view !== "side_on" && !doubtful(m))
      .sort((x, y) => y.created - x.created).map((m) => ({ id: m.id, name: m.name }));
    const prog = playerProgress(p, mine.map(held).map((m) => ({ meta: m, summary: m.summary })));
    // a ball filmed by two cameras: each session knows its pair (for a link to both together)
    const sessions = prog.sessions.map((x: { id: string }) => ({ ...x, pair: metas.get(x.id)?.pair ?? null }));
    return { player: playerOut(p), ...prog, sessions, pace, balls, untracked } as unknown as PlayerProgress;
  },
  upload: async (file: File, opts: { bowling_arm: string; height_cm?: number; slowmo_factor: number; player_id?: string | null }, onProgress?: (f: number) => void) => {
    await loadAll();
    const ext = (file.name.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase();
    if (!ALLOWED.includes(ext) && !file.type.startsWith("video/")) throw new Error(`Unsupported file type '${ext || "?"}'. Choose an MP4, MOV, WEBM or MKV video.`);
    if (opts.height_cm !== undefined && opts.height_cm !== null && !(opts.height_cm >= 120 && opts.height_cm <= 230)) throw new Error("Height must be between 120 and 230 cm.");
    if (!(opts.slowmo_factor >= 1 && opts.slowmo_factor <= 20)) throw new Error("Clip speed must be between 1x and 20x slow motion.");
    if (file.size === 0) throw new Error("The chosen file is empty.");
    if (!(await looksLikeVideo(file))) {
      throw new Error("This file doesn't look like a video. Choose the clip itself (MP4, MOV, WEBM, MKV or AVI) — not a photo, document or shortcut to it.");
    }
    if (file.size > 600e6) throw new Error("This file is larger than 600 MB. Trim the clip around the delivery first.");
    // the clip, its display frames and the 3D data are kept in this browser
    const free = await db.freeSpace();
    if (free !== null && free < file.size + 150e6) {
      throw new Error("Your browser is short of storage space for this clip. Delete some old analyses, or trim the clip around the delivery.");
    }
    let playerId: string | null = null;
    if (opts.player_id) { await requirePlayer(opts.player_id).catch(() => { throw new Error("Unknown player."); }); playerId = opts.player_id; }
    const id = db.newId();
    await db.put("blob", `${id}/input`, file);
    onProgress?.(1);
    const m = newMeta(id, file.name.replace(/\.[^.]+$/, "") || "Delivery", file.size,
      { bowling_arm: (["auto", "left", "right"].includes(opts.bowling_arm) ? opts.bowling_arm : "auto") as Options["bowling_arm"],
        height_m: opts.height_cm ? Math.round(opts.height_cm) / 100 : null, slowmo_factor: opts.slowmo_factor }, playerId, file.type);
    try { await db.put("meta", id, m); }
    catch (e) { await db.del("blob", `${id}/input`).catch(() => undefined); throw e; }   // (no video left behind that nothing lists)
    metas.set(id, m);
    submit(id);
    return { id };
  },
  frameUrl: (id: string, frame: number) => urls.get(`${id}/f/${frame}`) ?? BLANK,
  meshUrl: (id: string, name: "mesh_rest.bin" | "pose.bin") => urls.get(`${id}/${name}`) ?? BLANK,
  exportUrl: (id: string, kind: "json" | "csv") => urls.get(`${id}/export.${kind}`) ?? BLANK,
  objUrl: (id: string, frame: number) => objFor(id, frame),
  videoUrl: (id: string) => urls.get(`${id}/input`) ?? BLANK,
  /** Whether the original video is kept (a backup restored without videos has none: it can't be re-analysed). */
  hasVideo: (id: string) => urls.has(`${id}/input`),
  backup,
  restore,
};

// keep the tab from silently stopping an analysis
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (running || queue.length) { e.preventDefault(); e.returnValue = ""; }
  });
}
