import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lazyPage } from "../lib/lazy";
import { MODE, api } from "../api";
import type { AnalysisMeta, AnalysisResult, EventKey, Insights } from "../types";
import { EVENTS, SLOWMO_OPTIONS, VIEW_LABEL } from "../lib/constants";
import { dateTime, fmt, realSec, DATE_LOCALE } from "../lib/format";
import { modelsCached } from "../lib/modelCache";
import Header from "./Header";
import FramePlayer from "./FramePlayer";
import Timeline from "./Timeline";
import CoachingPanel from "./CoachingPanel";
import MetricsPanel from "./MetricsPanel";
import Charts from "./Charts";
import Inspector from "./Inspector";
import Settings from "./Settings";
import ErrorBoundary from "./ErrorBoundary";
import FrameCard from "./FrameCard";
import PaceCard from "./PaceCard";
import ClipMaker from "./ClipMaker";
import CreaseCard from "./CreaseCard";
import OtherDeliveries from "./OtherDeliveries";
import PairCard, { PairNotice } from "./PairCard";
import PlanPanel from "./PlanPanel";
import { Verdict } from "./InsightsCard";
import { setCurrentPlayer } from "../lib/player";
import { IAlert, IBack, ICheck, IChevronDown, IClock, ICube, IDownload, IEye, IFile, IFilm, IInfo, ILock, INext, IPause, IPlay, IPrev, IRefresh, ITarget, IVideo } from "./Icons";
import { SiteFooter } from "./Landing";
import { usePageTitle } from "../lib/title";
import ShareSummary from "./ShareSummary";

// three.js is large: the 3D viewer loads as its own chunk so the player and metrics appear first
const Viewer3D = lazyPage(() => import("./Viewer3D"));
const BioReplay = lazyPage(() => import("./BioReplay"));
const FaceIt = lazyPage(() => import("./FaceIt"));
const BallTracker = lazyPage(() => import("./BallTracker"));
const OnPitch3D = lazyPage(() => import("./OnPitch3D"));
import { FrameSource } from "../engine/video";
import { concerns } from "../lib/sanity";
import { armInDoubt } from "../lib/shown";
import { useBackCloses } from "../lib/backCloses";

const STAGES = [
  ["probe", "Reading your video", "Checking the frame rate and looking for camera cuts."],
  ["detect", "Finding everyone in the frame", "Spotting each person — bowler, batter, umpire — and following them frame to frame."],
  ["select", "Picking out the bowler", "Choosing the person whose arm sweeps over in a bowling action."],
  ["pose2d", "Tracking the bowler's joints", "Locating 17 body points on every frame of the delivery."],
  ["lift", "Rebuilding the action in 3D", "Estimating the depth of each joint from how the body moves."],
  ["events", "Finding the key moments", "Back-foot contact, front-foot contact, release and follow-through."],
  ["metrics", "Measuring angles & writing your coaching", "Comparing your angles and timings with published ranges."],
  ["mesh", "Fitting the 3D body model", "Shaping a full-body model to your movement for the 3D viewer."],
  ["save", MODE === "browser" ? "Saving to this browser" : "Saving results", MODE === "browser" ? "Storing the result on this device so you can come back to it." : "Storing the result so you can come back to it."],
] as const;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function PageMessage({ go, children }: { go: (to: string) => void; children: React.ReactNode }) {
  return (
    <>
      <Header go={go} />
      <main className="page narrow" id="main" tabIndex={-1}>{children}</main>
      <SiteFooter compact />
    </>
  );
}

export default function AnalysisPage({ id, go, initialTab }: { id: string; go: (to: string) => void; initialTab?: string }) {
  const [meta, setMeta] = useState<AnalysisMeta | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  usePageTitle(meta?.name);

  const load = useCallback(async () => {
    try {
      const r = await api.get(id);
      setMeta(r.meta);
      if (r.result) setResult(r.result);
      return r.meta;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, [id]);

  const active = meta?.status === "queued" || meta?.status === "running";
  // when an analysis finishes on screen, the results replace the progress page: put focus on their heading
  const prevStatus = useRef(meta?.status);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = meta?.status;
    if ((was === "running" || was === "queued") && meta?.status === "done") {
      window.setTimeout(() => {
        const h = document.querySelector<HTMLElement>("main h1");
        if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
      }, 150);
    }
  }, [meta?.status]);
  useEffect(() => {
    // initial load, then poll while the analysis is queued/running (also after a re-run is started)
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      const m = await load();
      if (stop) return;
      if (m && (m.status === "queued" || m.status === "running")) timer = window.setTimeout(tick, 900);
    };
    if (meta === null || active) tick();
    return () => { stop = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, active]);

  if (error) {
    return (
      <PageMessage go={go}>
        <div className="card proc">
          <div className="notice error"><IAlert size={16} /> <div><b>Couldn't open this analysis.</b> {error}</div></div>
          <button className="btn" style={{ marginTop: 16 }} onClick={() => go("/")}><IBack size={16} /> Back to your analyses</button>
        </div>
      </PageMessage>
    );
  }
  if (!meta) {
    return (
      <>
        <Header go={go} />
        <main className="page" id="main" tabIndex={-1} aria-busy="true"><AnalysisSkeleton /></main>
      </>
    );
  }
  if (meta.status === "queued" || meta.status === "running") return <Processing meta={meta} go={go} />;
  if (meta.status === "failed") return <Failed meta={meta} go={go} onRetry={async (slowmo) => { await api.rerun(id, slowmo ? { slowmo_factor: slowmo } : {}); setResult(null); await load(); }} />;
  if (!result) return null;
  return <Dashboard id={id} meta={meta} result={result} setResult={setResult} setMeta={setMeta} go={go} reload={load}
    initialTab={initialTab === "plan" ? ("plan" as const) : undefined} openTrack={initialTab === "track"} />;
}

export function AnalysisSkeleton() {
  return (
    <div className="skel-page">
      <div className="skeleton-box" style={{ height: 64, maxWidth: 520 }} />
      <div className="skeleton-box" style={{ height: 150 }} />
      <div className="skel-grid">
        <div className="skeleton-box" style={{ aspectRatio: "16 / 10" }} />
        <div className="stack" style={{ gap: 18 }}>
          <div className="skeleton-box" style={{ height: 300 }} />
          <div className="skeleton-box" style={{ height: 120 }} />
        </div>
      </div>
    </div>
  );
}

function ProcRing({ value }: { value: number }) {
  const R = 33, C = 2 * Math.PI * R;
  return (
    <div className="proc-ring" aria-hidden="true">
      <svg width="78" height="78" viewBox="0 0 78 78">
        <circle cx="39" cy="39" r={R} stroke="var(--c-line-2)" strokeWidth="7" fill="none" />
        <circle cx="39" cy="39" r={R} stroke="var(--c-accent)" strokeWidth="7" fill="none" strokeLinecap="round"
          strokeDasharray={`${Math.max(0.01, C * value)} ${C}`} style={{ transition: "stroke-dasharray .4s" }} />
      </svg>
      <b>{Math.round(value * 100)}%</b>
    </div>
  );
}

function Processing({ meta, go }: { meta: AnalysisMeta; go: (to: string) => void }) {
  const [cached, setCached] = useState(true);
  useEffect(() => { if (MODE === "browser") void modelsCached().then(setCached); }, []);
  const cur = STAGES.findIndex(([k]) => k === meta.stage);
  const p = meta.progress || 0;
  const queued = meta.status === "queued";
  // the engine's live note for the current step: the one-time model download, or a pause while the tab is hidden
  const live = meta.stage_label && /^(Loading the analysis models|Paused)/.test(meta.stage_label) ? meta.stage_label : null;
  const paused = !!live && live.startsWith("Paused");
  const left = meta.elapsed && meta.progress && meta.progress > 0.15 && meta.progress < 0.99
    ? Math.max(5, Math.round((meta.elapsed * (1 - meta.progress)) / meta.progress / 5) * 5) : null;
  return (
    <>
      <Header go={go} />
      <main className="page narrow" id="main" tabIndex={-1}>
        <div className="card proc">
          <div className="proc-head">
            <ProcRing value={p} />
            <div className="grow">
              <h1 className="proc-title">
                {queued
                  ? meta.queue_position ? `In the queue — ${meta.queue_position} ahead of you` : "Starting…"
                  : "Analysing your delivery"}
              </h1>
              <div className="proc-name" title={meta.name}>{meta.name}</div>
            </div>
          </div>
          <div className="progress lg" style={{ marginTop: 20 }} role="progressbar" aria-label="Analysis progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}>
            <i style={{ width: `${p * 100}%` }} />
          </div>
          <div className="proc-meta">
            {cur >= 0 && <span>Step {cur + 1} of {STAGES.length}</span>}
            {meta.elapsed ? <span><IClock size={14} /> {mmss(meta.elapsed)} elapsed</span> : null}
            {left !== null && <span>About {left < 60 ? `${left} s` : `${Math.round(left / 60)} min`} left</span>}
          </div>
          <div className="sr-only" aria-live="polite">{cur >= 0 ? `Step ${cur + 1} of ${STAGES.length}: ${STAGES[cur][1]}` : ""}</div>
          <ol className="stages">
            {STAGES.map(([k, label, detail], i) => {
              const state = cur < 0 ? "" : i < cur ? "done" : i === cur ? "on" : "";
              return (
                <li key={k} className={`stage ${state}`} aria-current={state === "on" ? "step" : undefined}>
                  <span className="ic">{state === "done" ? <ICheck size={13} /> : state === "on" ? <div className="spinner sm" /> : i + 1}</span>
                  <div>
                    <b>{label}</b>
                    {state === "on" && <small>{live && !paused ? live : detail}</small>}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="proc-foot">
            {paused && (
              <div className="notice warn" role="status"><IAlert size={16} /> <div><b>Paused.</b> Seamly only analyses while this tab is visible (browsers slow down or stop video decoding in background tabs). Come back to this tab and it carries on.</div></div>
            )}
            {MODE === "browser" ? (
              <div className="notice ok"><ILock size={16} /> <div>Your video stays on this device. Keep this tab open until it finishes.</div></div>
            ) : (
              <div className="notice"><IInfo size={16} /> <div>You can leave this page — the analysis keeps running on your Seamly server and will appear in your history.</div></div>
            )}
            {MODE === "browser" && !cached && <p>This first one also downloads the analysis models (about 170 MB, once).</p>}
          </div>
        </div>
      </main>
    </>
  );
}

function Failed({ meta, go, onRetry }: { meta: AnalysisMeta; go: (to: string) => void; onRetry: (slowmo?: number) => Promise<void> }) {
  const cur = Math.round(meta.options?.slowmo_factor || 1);
  const [slowmo, setSlowmo] = useState(String(meta.suggest?.slowmo_factor ?? cur));   // preselect the suggested fix
  const [busy, setBusy] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  // what went wrong decides what is worth offering: filming tips, a clip-speed retry, or just another clip
  const err = meta.error || "";
  const kind: "fps" | "file" | "detect" | "other" =
    meta.suggest || /frames per second|repeats|clip speed/i.test(err) ? "fps"
    : /decode|look like a video|too short|long; please trim|no decodable|no duration|couldn't open|took too long to load|no longer stored/i.test(err) ? "file"
    : /couldn't find a bowling delivery/i.test(err) ? "detect" : "other";
  const remove = async () => {
    if (!window.confirm("Delete this analysis?")) return;
    setBusy(true);
    try { await api.remove(meta.id); go("/"); }
    catch (e) { setRetryError((e as Error).message); setBusy(false); }
  };
  const retry = async () => {
    setBusy(true);
    setRetryError(null);
    try { await onRetry(Number(slowmo) !== cur ? Number(slowmo) : undefined); }
    catch (e) { setRetryError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Header go={go} />
      <main className="page narrow" id="main" tabIndex={-1}>
        <div className="card proc">
          <div className="proc-head">
            <span className="empty-icon" style={{ width: 56, height: 56, borderRadius: 16, color: "var(--c-watch)" }}><IAlert size={26} /></span>
            <div className="grow">
              <h1 className="proc-title">We couldn't analyse this clip</h1>
              <div className="proc-name" title={meta.name}>{meta.name}</div>
            </div>
          </div>
          <div className="notice warn" style={{ marginTop: 20 }}><IAlert size={16} /> <div>{meta.error || "Unknown error"}</div></div>
          {kind === "detect" && (
            <ul className="fail-tips">
              <li>The bowler should fill at least a third of the frame's height: stand closer, or zoom in before you start recording (not during it).</li>
              <li>Keep the camera still. A tripod, or a phone propped on a bag, works; panning to follow the bowler makes the action hard to track.</li>
              <li>One delivery per clip works best: trim long videos to the delivery (under {MODE === "browser" ? "a minute" : "2 minutes"}).</li>
            </ul>
          )}
          <div className="row wrap" style={{ gap: 10, marginTop: 16 }}>
            <button className="btn" onClick={() => go("/")}><IBack size={16} /> Choose another clip</button>
            <button className="btn ghost" disabled={busy} onClick={remove}>Delete</button>
            <div className="grow" />
            {kind === "fps" && (
              <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <span className="label">Clip speed</span>
                <select className="input" style={{ width: 210 }} value={slowmo} onChange={(e) => setSlowmo(e.target.value)}>
                  {SLOWMO_OPTIONS.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
                </select>
              </label>
            )}
            {/* the analysis is deterministic: retrying a clip with no delivery in it gives the same answer */}
            {kind !== "file" && kind !== "detect" && (
              <button className="btn primary" disabled={busy} onClick={retry}>{busy ? <div className="spinner sm" /> : <IRefresh size={16} />} {Number(slowmo) !== cur ? "Retry at this clip speed" : "Retry"}</button>
            )}
          </div>
          {retryError && <div className="notice error" style={{ marginTop: 12 }}><IAlert size={16} /> <div>{retryError}</div></div>}
        </div>
      </main>
      <SiteFooter compact />
    </>
  );
}

/** Time of window frame i from ball release, as the Frame tab shows it: "−120 ms", "release", "+640 ms". */
function relMs(r: AnalysisResult, i: number): string {
  const ms = Math.round(realSec(r.frames.times[i] - (r.events.br?.time ?? r.frames.times[0]), r.options.slowmo_factor) * 1000);
  return ms === 0 ? "release" : `${ms > 0 ? "+" : "−"}${Math.abs(ms)} ms`;
}

type Tab = "coach" | "plan" | "metrics" | "charts" | "frame" | "settings";

/** Smooth-scroll to an element; jump if the browser ignores smooth scrolling (some do, e.g. with reduced motion). */
function scrollToEl(el: HTMLElement | null) {
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  window.setTimeout(() => { if (Math.abs(el.getBoundingClientRect().top) > 60) el.scrollIntoView({ block: "start" }); }, 700);
}

function Dashboard({ id, meta, result, setResult, setMeta, go, reload, initialTab, openTrack }: {
  id: string; meta: AnalysisMeta; result: AnalysisResult; setResult: (r: AnalysisResult) => void;
  setMeta: (m: AnalysisMeta) => void; go: (to: string) => void; reload: () => Promise<AnalysisMeta | null>;
  initialTab?: Tab;
  /** Arrived to track the ball (from the pitch map, or the last delivery's tracker): open the tracker straight away. */
  openTrack?: boolean;
}) {
  const f0 = result.frames.start;
  const f1 = result.frames.end;

  const [frame, setFrame] = useState(result.events.br?.frame ?? f0);
  const [playing, setPlaying] = useState(false);
  const [face, setFace] = useState(false); // the delivery from the batter's end, over the page
  const faceBtn = useRef<HTMLButtonElement>(null);
  const [track, setTrack] = useState(false); // tracking the real ball, over the page
  const trackBtn = useRef<HTMLButtonElement>(null);
  const [pitch, setPitch] = useState<null | "marks" | "view">(null);   // measuring on the pitch: marking it, then the 3D view
  const pitchBtn = useRef<HTMLButtonElement>(null);
  const doubts = useMemo(() => (result ? concerns(result) : []), [result]);
  // The pitch is found and the bowler measured on it without being asked, when a clip from behind opens: nothing to
  // mark. "none": it was looked for and nothing of known size was found at both ends (a net with no stumps, say).
  const [autoPitch, setAutoPitch] = useState<"idle" | "running" | "none">("idle");
  const blocked = doubts.some((c) => c.level === "block");
  // the bowling arm is not settled: asked at the top of the page, and nothing that puts the ball in a hand opens first
  const askArm = armInDoubt(result);
  const openedTrack = useRef(false);
  useEffect(() => {
    if (!openTrack || openedTrack.current) return;
    openedTrack.current = true;
    // (as the button: not on a clip the page will not vouch for)
    if (result.events.br && api.hasVideo(id) && result.view.view !== "side_on" && !blocked && !askArm) setTrack(true);
    else if (askArm) openedTrack.current = false;   // (once it is answered)
  }, [openTrack, result, id, blocked, askArm]);
  const metaNow = useRef(meta);
  metaNow.current = meta;
  useEffect(() => {
    // (not re-run when the measurement it saves arrives: it goes on from the pitch to the ball in one go)
    if (MODE !== "browser" || !result || result.view.view !== "behind" || !result.events.br || !api.hasVideo(id) || metaNow.current?.onpitch || blocked || askArm) return;
    const key = `seamly:onpitch-auto:${id}:${result.frames.start}-${result.events.br.frame}`;
    try { if (localStorage.getItem(key)) { setAutoPitch("none"); return; } } catch { /* no storage */ }
    let alive = true, opened: FrameSource | null = null;
    const timer = setTimeout(() => {
      setAutoPitch("running");
      (async () => {
        const [{ autoCamera }, { measureWithDoubt, recordOnPitch }] = await Promise.all([import("../lib/autocam"), import("../lib/onpitch")]);
        const blob = await (await fetch(api.videoUrl(id))).blob();
        const fs = await FrameSource.open(blob, 1e9, result.video.reader ?? 1);
        opened = fs;
        const k = Math.min(1, 1920 / fs.info.width), w = Math.round(fs.info.width * k), h = Math.round(fs.info.height * k);
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        const reader = { w, h, get: async (f: number) => { await fs.seek(Math.max(0, Math.min(fs.info.frameCount - 1, f))); g.drawImage(fs.video, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; } };
        // localStorage "seamly:debug" = "1" prints how the pitch was looked for (for diagnosing a clip)
        let dbg: ((l: string) => void) | undefined;
        try { if (localStorage.getItem("seamly:debug") === "1") dbg = (l) => console.info("[pitch] " + l.slice(0, 600)); } catch { /* no storage */ }
        const t0 = performance.now();
        const found = await autoCamera(reader, result, undefined, () => !alive, dbg);
        dbg?.(`finding the pitch took ${Math.round(performance.now() - t0)} ms: ${found ? found.how : "nothing found"}`);
        if (!alive) return;
        const m = found ? measureWithDoubt(result, found.marks, w, h, found.markFrame, found.shifts, found.tapPx) : null;
        if (!found || !m) { try { localStorage.setItem(key, "1"); } catch { /* no storage */ } setAutoPitch("none"); return; }
        const next = await api.patch(id, { onpitch: recordOnPitch(m.o, m.cam, found.markFrame, found.marks, { auto: found.how, tapPx: found.tapPx, far: found.far }) });
        if (!alive) return;
        setMeta(next); setAutoPitch("idle");
        if (m.o.release) flash(`Measured on the pitch: the ball left the hand ${m.o.release.height.value.toFixed(2)} m up. Open "On the pitch" for the rest.`);
        // and the ball itself, with the same camera: kept only when the flight found fits tightly (nobody is looking
        // over its shoulder here; the Track the ball screen is still there to look for it with help)
        if (next.track) return;
        // (a camera worked out from the bowler's end alone knows the far end poorly: the ball is followed only when
        // the batter's wicket was found too, or the whole crease pattern was)
        if (found.how === "stumps" || (found.how === "near creases" && !found.far?.length)) { dbg?.("ball: not looked for (the pitch was found from the wickets alone, or from the bowler's end alone: neither fixes its length well enough for a speed nobody checks)"); return; }
        const T = await import("../lib/tracker"), { solveCameraPoints, isCamera, worldOf } = await import("../lib/camcal"), { trackingMarks } = await import("../lib/autocam");
        const tMarks = trackingMarks(found.marks, found.far);
        const tCam = found.far ? solveCameraPoints(tMarks.map((q) => ({ world: worldOf(q), px: q.px })), w, h) : m.cam;
        const plain = T.poseHints(result, w), rel = m.o.release;
        if (!isCamera(tCam) || !plain) return;
        // the release as measured on the pitch a moment ago: where the ball starts is no longer a rule of thumb
        const measured = rel ? { z: rel.p[2], zSigma: m.o.frontSeen ? 0.25 : 0.45, height: rel.height.value, heightSigma: rel.height.sigma, frame: rel.topFrame } : null;
        const hints = { ...plain, measured };
        const sc = await T.scan(reader, tCam, found.markFrame, hints, undefined, () => !alive);
        const a = sc ? T.autoTrack(tCam, sc, hints, null, dbg) : null;
        if (dbg && sc) { const b = T.autoTrack(tCam, sc, plain, null); dbg(`ball without the measured release: ${b ? b.tracked.release.kmh.value.toFixed(1) + " km/h" : "not found"}`); }
        dbg?.(`ball: ${!sc ? "too few frames after the release" : !a ? "not found" : "found"}`);
        if (!alive || !a || !sc) return;
        const tr = T.withDoubt(a.tracked, tCam, tMarks, a.sightings, sc.shifts, a.hints, null), kmh = tr.release.kmh.value;
        dbg?.(`ball: ${kmh.toFixed(1)} km/h ± ${tr.release.kmh.sigma.toFixed(1)}, ${tr.used} sightings, ${tr.rmsPx.toFixed(2)} px off the flight; leaves the hand at x ${tr.release.p[0].toFixed(3)} y ${tr.release.p[1].toFixed(3)} z ${tr.release.p[2].toFixed(3)} t ${tr.release.t.toFixed(4)} (told: z ${measured ? measured.z.toFixed(3) : "-"} y ${measured ? measured.height.toFixed(3) : "-"})`);
        if (tr.used < 6 || tr.rmsPx > Math.max(2.5, w / 600) || kmh < 55 || kmh > 165 || tr.release.kmh.sigma > 0.15 * kmh) return;
        const moved = a.hints.releaseFrame !== hints.releaseFrame;
        const withBall = await api.patch(id, { track: { ...T.recordOf(tCam, found.markFrame, tMarks, null, a.sightings, sc.shifts, tr, a.hints), measured: measured ? [measured.z, measured.zSigma, measured.height, measured.heightSigma, ...(measured.frame != null ? [measured.frame] : [])] : null, release: moved ? a.hints.releaseFrame : null, releaseSigma: moved ? 1.5 : null, unchecked: true } });
        if (!alive) return;
        setMeta(withBall);
        flash(`Ball tracked: ${Math.round(kmh)} km/h out of the hand. Open "Ball tracked" or "Face it" to see it.`);
      })().catch(() => { if (alive) setAutoPitch("none"); });
    }, 1200);
    return () => { alive = false; clearTimeout(timer); opened?.close(); };
  }, [id, result, blocked, askArm]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [bio, setBio] = useState(false);   // the 3D bio-mech replay, over the page
  const bioBtn = useRef<HTMLButtonElement>(null);
  useBackCloses(bio || face || track || pitch !== null, () => { setBio(false); setFace(false); setTrack(false); setPitch(null); });
  const askRef = useRef<HTMLDivElement>(null);
  const [pickArm, setPickArm] = useState(false);   // the header's arm chip was pressed: the two arms to choose from
  /** Open a view that puts the ball in a hand, once the hand is known. */
  const withArm = (open: () => void) => {
    setPlaying(false);
    if (!askArm) { open(); return; }
    scrollToEl(askRef.current);
    askRef.current?.querySelector("button")?.focus({ preventScroll: true });
    flash("First say which arm bowls.", true);
  };
  const [speed, setSpeed] = useState(0.25);
  const [loop, setLoop] = useState(true);
  const [tab, setTab] = useState<Tab>(initialTab ?? "coach");
  const tabsRef = useRef<HTMLDivElement>(null);
  // plain-language summary, back-health screen and practice plan (they follow every edit of the result)
  const [ins, setIns] = useState<Insights | null>(null);
  const [insErr, setInsErr] = useState<string | null>(null);
  const [insTry, setInsTry] = useState(0);
  useEffect(() => {
    let live = true;
    setInsErr(null);
    api.insights(id).then((x) => live && setIns(x)).catch((e) => { if (live) { setIns(null); setInsErr((e as Error).message); } });
    return () => { live = false; };
  }, [id, result, meta.player_id, insTry]);
  // opened from a link to the plan: scroll to it once the summary above it has loaded (it shifts the layout)
  const scrolled = useRef(false);
  useEffect(() => {
    if (!initialTab || !ins || scrolled.current) return;
    scrolled.current = true;
    const jump = () => tabsRef.current?.scrollIntoView({ block: "start" });
    window.setTimeout(jump, 150);
    // the lazily loaded 3D viewer can still shift the layout: correct once, unless the user has scrolled since
    window.setTimeout(() => {
      const top = tabsRef.current?.getBoundingClientRect().top ?? 0;
      if (Math.abs(top - 70) > 40 && window.scrollY > 100) jump();
    }, 900);
  }, [initialTab, ins]);
  // a plan link followed while this analysis is already open (back/forward, a pasted link) only changes the hash
  useEffect(() => {
    if (!initialTab) return;
    setTab(initialTab);
    if (scrolled.current) tabsRef.current?.scrollIntoView({ block: "start" });
  }, [initialTab]);
  const openPlan = () => {
    setTab("plan");
    scrollToEl(tabsRef.current);
  };
  // "Show me": go to the moment and bring the video into view (it can be far down the page, especially on a phone)
  const playerRef = useRef<HTMLDivElement>(null);
  const jumpTo = (k: EventKey) => {
    const e = result.events[k];
    if (!e) return;
    setPlaying(false);
    setFrame(e.frame);
    scrollToEl(playerRef.current);
    playerRef.current?.focus({ preventScroll: true });   // the frame keys (← → 1–5) work from here at once
  };
  const openCoaching = () => {
    setTab("coach");
    scrollToEl(tabsRef.current);
  };
  const armLabel = result.bowling_arm.arm === "right" ? "Right-arm" : "Left-arm";
  const armUnsure = result.bowling_arm.source !== "user" && result.bowling_arm.confidence < 0.7;
  const fileBase = `seamly-${(meta.name || "delivery").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "delivery"}`;
  const ext = ({ "video/quicktime": "mov", "video/webm": "webm", "video/x-matroska": "mkv", "video/x-msvideo": "avi", "video/avi": "avi", "video/x-m4v": "m4v" } as Record<string, string>)[meta.input_type ?? ""] ?? "mp4";
  const videoName = `${fileBase}-original.${ext}`;
  const uploadRetest = () => {
    if (ins?.player) setCurrentPlayer(ins.player.id);
    go("/");
  };
  const assignPlayer = async (pid: string | null) => {
    try {
      setMeta(await api.patch(id, { player_id: pid }));
      // distances use the player's height (from their profile, else typical for their age): recompute with it
      await recompute({}, pid ? "Added to the player's progress" : "Removed from the player");
      // a delivery with the other bowling arm would mix two actions in their progress: say so
      const pl = pid ? (await api.players().catch(() => [])).find((p) => p.id === pid) : undefined;
      if (pl && (pl.arm === "left" || pl.arm === "right") && pl.arm !== result.bowling_arm.arm) {
        flash(`This delivery is ${result.bowling_arm.arm}-arm but ${pl.name}'s profile says ${pl.arm}-arm. Check the bowling arm above, or the player.`, true);
      }
    } catch (e) {
      flash((e as Error).message, true);
    }
  };
  const [selMetric, setSelMetric] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); menuBtn.current?.focus(); } };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [menu]);
  const [overlay, setOverlay] = useState({ skeleton: true, angles: true, trail: true });
  const [others, setOthers] = useState<AnalysisMeta[]>([]);
  useEffect(() => {
    api.list().then((l) => setOthers(l.filter((m) => m.status === "done" && m.id !== id))).catch(() => undefined);
  }, [id]);

  const flash = useCallback((text: string, error = false) => {
    setToast({ text, error });
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  // playback (uses the video's timestamps, scaled by speed). The frame is advanced here, outside React's
  // state updater, so StrictMode's double-invoked updaters can't double-step it.
  const playRef = useRef({ last: 0, acc: 0 });
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    playRef.current = { last: performance.now(), acc: 0 };
    const times = result.frames.times;
    const loopLo = loop ? (result.events.bfc?.frame ?? f0) - Math.round(result.fps * 0.35) : f0;
    const loopHi = loop ? (result.events.ft?.frame ?? f1 - 1) + Math.round(result.fps * 0.15) : f1 - 1;
    const lo = Math.max(f0, loopLo), hi = Math.min(f1 - 1, loopHi);
    const step = (now: number) => {
      const dt = (now - playRef.current.last) / 1000;
      playRef.current.last = now;
      playRef.current.acc += dt * speed;
      let f = frameRef.current;
      while (true) {
        const i = f - f0;
        const nextDt = i + 1 < times.length ? Math.max(1e-4, times[i + 1] - times[i]) : 1 / result.fps;
        if (playRef.current.acc < nextDt) break;
        playRef.current.acc -= nextDt;
        f += 1;
        if (f > hi) f = lo;
      }
      if (f < lo || f > hi) f = lo;
      if (f !== frameRef.current) { frameRef.current = f; setFrame(f); }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, loop, result, f0, f1]);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;            // browser / OS shortcuts
      if (document.querySelector("[aria-modal=true]")) return;   // a dialog over the page (clip, summary image) has the keys
      const el = e.target as HTMLElement | null;
      // single-key shortcuts only while nothing else has focus or focus is in the video player, so they never
      // clash with screen-reader keys or typing elsewhere on the page
      // (clicking an empty part of the page focuses <main>, which counts as nothing)
      if (el && el !== document.body && el.tagName !== "H1" && el.tagName !== "MAIN" && !el.closest?.(".card.player, .card.viewer, .pace-card, .pace-bar")) return;
      if (el?.closest?.("input:not([type=checkbox]), select, textarea, [contenteditable], [role=tablist], [role=menu]")) return;   // they use the arrows
      if (el?.closest?.("button, a, input[type=checkbox]") && (e.key === " " || e.key === "Enter")) return;   // native activation
      if (e.key === " " || e.key === "k") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "ArrowRight" || e.key === "l") { e.preventDefault(); setPlaying(false); setFrame((f) => Math.min(f1 - 1, f + (e.shiftKey ? 5 : 1))); }
      else if (e.key === "ArrowLeft" || e.key === "j") { e.preventDefault(); setPlaying(false); setFrame((f) => Math.max(f0, f - (e.shiftKey ? 5 : 1))); }
      else {
        const idx = ["1", "2", "3", "4", "5"].indexOf(e.key);
        if (idx >= 0) {
          const ev = result.events[EVENTS[idx].key];
          if (ev) { setPlaying(false); setFrame(ev.frame); }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [f0, f1, result.events]);

  // edits queue up (the data layer applies them in order): stay busy until the last one has landed
  const pending = useRef(0);
  const recompute = useCallback(async (body: Parameters<typeof api.recompute>[1], message: string) => {
    pending.current++;
    setBusy(true);
    try {
      const r = await api.recompute(id, body);
      setResult(r.result);
      setMeta(r.meta);
      flash(message);
      return r.result;
    } catch (e) {
      flash((e as Error).message, true);
      return null;
    } finally {
      if (--pending.current === 0) setBusy(false);
    }
  }, [id, setResult, setMeta, flash]);

  // the user has said which arm this bowler bowls with: use it here, and remember it in their profile so the
  // next clip of them doesn't have to guess
  const confirmArm = async (arm: "left" | "right") => {
    const who = ins?.player;
    const done = await recompute({ bowling_arm: arm }, `${arm === "right" ? "Right" : "Left"}-arm${arm === result.bowling_arm.arm ? " confirmed" : " — results updated"}${who ? `, and saved to ${who.name}'s profile` : ""}`);
    if (!done) return;
    setPickArm(false);
    if (who) await api.updatePlayer(who.id, { arm }).catch(() => undefined);
  };

  const setEvent = useCallback(async (k: EventKey, fr: number) => {
    const label = EVENTS.find((e) => e.key === k)!.label;
    const r = await recompute({ events: { [k]: fr } }, `${label} set to frame ${fr} — metrics updated`);
    // the delivery's order is kept (back-foot contact, front-foot contact, release, follow-through): a marker put
    // where that order can't hold is placed back
    const got = r?.events[k]?.frame;
    if (r && got !== undefined && got !== fr) flash(`${label} can't be at frame ${fr} without breaking the order of the delivery: kept at frame ${got}`, true);
  }, [recompute, flash]);

  const resetEdits = async () => {
    setBusy(true);
    try {
      const r = await api.reset(id, true);
      setResult(r.result);
      setMeta(r.meta);
      flash("Event markers restored to automatic detection");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const rerun = async (body: Parameters<typeof api.rerun>[1]) => {
    try {
      await api.rerun(id, body);
      await reload();
    } catch (e) {
      flash((e as Error).message, true);
    }
  };

  const ev = result.events;
  const i = frame - f0;
  const edited = result.events_edited || [];
  const cur = useMemo(() => {
    const near = EVENTS.filter((e) => ev[e.key] && Math.abs(ev[e.key]!.frame - frame) === 0);
    return near.map((e) => e.short).join(" · ");
  }, [ev, frame]);

  const created = new Date(meta.created * 1000).toLocaleDateString(DATE_LOCALE, { day: "numeric", month: "short", year: "numeric" });
  const TABS: [Tab, string][] = [["coach", "Coaching"], ["plan", "Practice plan"], ["metrics", "Metrics"], ["charts", "Charts"], ["frame", "All values"], ["settings", "Detection & settings"]];

  return (
    <>
      <Header go={go}>
        {busy && <span className="engine-status"><div className="spinner sm" /> <span className="hide-sm">Updating…</span></span>}
      </Header>
      <main className="page" id="main" tabIndex={-1}>
        <div className="an-head">
          <div className="an-head-main">
            <button type="button" className="back-link" onClick={() => go("/")}><IBack size={15} /> Your analyses</button>
            <h1 className="an-title">{meta.name}</h1>
            <div className="an-chips">
              {ins?.player && (
                <button type="button" className="chip accent" onClick={() => go(`/p/${ins.player!.id}`)} title="Open this player's progress">
                  {ins.player.name} ›
                </button>
              )}
              <span className="chip">{created}</span>
              <span className={`chip ${result.view.oblique ? "watch" : ""}`}
                title={result.view.oblique ? "The camera is at an angle to the pitch, so knee, trunk, stride, side-bend and alignment aren't rated" : undefined}>
                {VIEW_LABEL[result.view.view]}{result.view.oblique ? " · angled" : ""}
              </span>
              <button type="button" className={`chip ${armUnsure ? "warn" : ""}`} aria-expanded={pickArm} aria-controls="arm-pick" onClick={() => setPickArm((v) => !v)}
                title={`${result.bowling_arm.source === "user" ? "Set by you" : `Detected from the video with ${Math.round(result.bowling_arm.confidence * 100)}% agreement between cues`}. Click to change it.`}>
                {armLabel}{armUnsure ? "?" : ""} <IChevronDown size={12} />
              </button>
              <span className="chip">{fmt(result.fps_real)} fps</span>
            </div>
            {pickArm && (
              <div className="arm-pick" id="arm-pick" role="group" aria-label="Which arm does this bowler bowl with?">
                <span>Bowls with the</span>
                {(["right", "left"] as const).map((a) => (
                  <button key={a} type="button" className={`btn sm ${result.bowling_arm.arm === a ? "active" : ""}`} aria-pressed={result.bowling_arm.arm === a} disabled={busy}
                    onClick={() => (result.bowling_arm.arm === a && !askArm ? setPickArm(false) : void confirmArm(a))}>{a} arm</button>
                ))}
                {busy && <span className="spinner sm" />}
              </div>
            )}
          </div>
          <div className="an-actions">
            {others.length > 0 && (
              <select className="input" value="" onChange={(e) => e.target.value && go(`/compare/${id}/${e.target.value}`)} aria-label="Compare this delivery with another analysis" title="Compare this delivery with another analysis">
                <option value="">Compare with…</option>
                {others.map((m) => <option key={m.id} value={m.id}>{m.name} · {dateTime(m.created, false)}{m.score !== null ? ` · ${m.score}/100` : ""}</option>)}
              </select>
            )}
            <button className="btn" onClick={() => go(`/r/${id}`)}><IFile size={15} /> Report</button>
            <ShareSummary meta={meta} result={result} ins={ins} fileBase={fileBase} />
            <button ref={bioBtn} className="btn" onClick={() => withArm(() => setBio(true))} disabled={doubts.some((c) => c.level === "block")}
              title={doubts.some((c) => c.level === "block") ? "Not available: this analysis didn't find a usable delivery (see the note above)" : "The delivery replayed in 3D, broadcast style: a skeleton on the pitch, the arm's speed, and the numbers at each key moment"}><ICube size={15} /> 3D replay</button>
            <button ref={faceBtn} className="btn" onClick={() => withArm(() => setFace(true))} disabled={!result.events.br || doubts.some((c) => c.level === "block")}
              title="Stand at the batter's end and face this delivery in 3D, in real time: the ball's flight from this release point, and what the release is worth"><IEye size={15} /> Face it</button>
            {MODE === "browser" && (
              <button ref={trackBtn} className={`btn ${meta.track ? "has" : ""}`} onClick={() => withArm(() => setTrack(true))} disabled={!result.events.br || !api.hasVideo(id) || doubts.some((c) => c.level === "block")}
                title="Measure this ball's real flight from the video: mark the pitch, and the ball is found frame by frame. Speed, where it pitched, swing, and whether it was hitting the stumps"><ITarget size={15} /> {meta.track ? `Ball tracked · ${Math.round(meta.track.kmh)} km/h` : "Track the ball"}</button>
            )}
            {MODE === "browser" && result.view.view !== "side_on" && (
              <button ref={pitchBtn} className={`btn ${meta.onpitch ? "has" : ""}`} disabled={!result.events.br || !api.hasVideo(id) || doubts.some((c) => c.level === "block")}
                onClick={() => withArm(async () => {
                  if (meta.onpitch) { setPitch("view"); return; }
                  // a ball tracked on this clip has the pitch marked already: the same marks serve
                  if (meta.track?.marks?.length) {
                    try { setMeta(await api.patch(id, { onpitch: { v: 1, w: meta.track.w, h: meta.track.h, markFrame: meta.track.markFrame, marks: meta.track.marks, release: null, releaseSigma: null, front: null, back: null, stride: null, stature: null, popping: null, runup: null } })); setPitch("view"); return; } catch { /* mark it afresh */ }
                  }
                  if (autoPitch === "running") { flash("Still finding the pitch in this clip: a few seconds more."); return; }
                  flash("The creases could not be made out in this clip on their own. If both wickets are in the picture, tap the foot and top of the middle stump at each end.", true);
                  setPitch("marks");
                })}
                title="The delivery rebuilt in real metres on the pitch: where each foot landed, where the ball left the hand, the stride and the bowler's height, measured against the stumps and creases"><ICube size={15} /> {meta.onpitch?.release ? `On the pitch · ${(meta.track?.measured && meta.track.releaseP && Math.abs(meta.track.releaseP[1] - meta.onpitch.release[1]) < 0.25 ? meta.track.releaseP[1] : meta.onpitch.release[1]).toFixed(2)} m release` : autoPitch === "running" ? "Finding the pitch…" : "On the pitch 3D"}</button>
            )}
            <ClipMaker meta={meta} result={result} ins={ins} fileBase={fileBase} frame={frame}
              onFrame={(f) => { setPlaying(false); setFrame(f); }} players={() => [...(playerRef.current?.querySelectorAll<HTMLCanvasElement>(".player-stage canvas") ?? [])]} />
            <div className="rel" ref={menuRef} onBlur={(e) => { if (!menuRef.current?.contains(e.relatedTarget as Node | null)) setMenu(false); }}>
              <button ref={menuBtn} className="btn" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-controls="export-list"><IDownload size={15} /> Export <IChevronDown size={14} /></button>
              {menu && (
                <div className="menu" id="export-list">
                  <a href={api.objUrl(id, frame)} download={`${fileBase}-frame-${frame}.obj`} onClick={() => setMenu(false)}><ICube size={15} /> 3D mesh of this frame (.obj)</a>
                  <a href={api.exportUrl(id, "csv")} download={`${fileBase}-angles.csv`} onClick={() => setMenu(false)}><IFile size={15} /> Joint-angle time series (.csv)</a>
                  <a href={api.exportUrl(id, "json")} download={`${fileBase}-analysis.json`} onClick={() => setMenu(false)}><IFile size={15} /> Full analysis (.json)</a>
                  {api.hasVideo(id) && <a href={api.videoUrl(id)} download={videoName} onClick={() => setMenu(false)}><IVideo size={15} /> Original video (.{ext})</a>}
                  <div className="menu-sep" />
                  <button onClick={() => { setMenu(false); go(`/r/${id}`); }}><IFilm size={15} /> Coaching report (print / PDF)</button>
                </div>
              )}
            </div>
          </div>
        </div>
        {meta.notice && (
          <div className="notice warn" style={{ marginBottom: 14 }}>
            <IAlert size={16} /> <div>{meta.notice}</div>
          </div>
        )}
        {askArm && (
          <div className="notice warn" ref={askRef} style={{ marginBottom: 14, scrollMarginTop: 70 }}>
            <IAlert size={16} />
            <div>
              <b>Is this a {armLabel.toLowerCase()} bowler?</b> The video doesn't make the bowling arm clear, and everything else
              (release, angles, coaching) depends on it, so nothing is rated until you say.
              <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                <button type="button" className="btn sm" disabled={busy} onClick={() => confirmArm(result.bowling_arm.arm)}>Yes, {armLabel.toLowerCase()}</button>
                <button type="button" className="btn sm" disabled={busy} onClick={() => confirmArm(result.bowling_arm.arm === "right" ? "left" : "right")}>
                  No, {result.bowling_arm.arm === "right" ? "left" : "right"}-arm
                </button>
              </div>
            </div>
          </div>
        )}
        {MODE === "browser" && <OtherDeliveries id={id} result={result} meta={meta} go={go} flash={flash} />}
        {doubts.map((c) => (
          <div key={c.key} className={`notice ${c.level === "block" ? "error" : "warn"}`} role={c.level === "block" ? "alert" : "status"} style={{ marginBottom: 14 }}>
            <IAlert size={16} />
            <div><b>{c.level === "block" ? "This analysis can't be trusted." : "Check this analysis."}</b> {c.text}</div>
          </div>
        ))}
        {MODE === "browser" && <PairNotice id={id} meta={meta} result={result} go={go} />}
        {ins || insErr
          ? <Verdict result={result} ins={ins} pace={meta.pace} armPending={askArm} onPlan={openPlan} onCoaching={openCoaching} onJump={jumpTo} />
          : <div className="skeleton-box verdict-skel" />}
        {MODE === "browser" && result.view.view === "behind" && (meta.onpitch?.release || autoPitch !== "idle") && (
          <div className="onp-strip" role="status">
            <b>On the pitch</b>
            {meta.onpitch?.release ? (() => { const o = meta.onpitch!, cmv = (v: number) => `${Math.round(Math.abs(v) * 100)} cm`;
              // with the ball tracked from this release, the flight's own start is the better reading of its height
              const relH = meta.track?.measured && meta.track.releaseP && Math.abs(meta.track.releaseP[1] - o.release![1]) < 0.25 ? meta.track.releaseP[1] : o.release![1]; return (
              <>
                <span><em>Release</em> {relH.toFixed(2)} m high{o.releaseSigma ? ` ± ${cmv(o.releaseSigma[1])}` : ""}, {cmv(o.release![0])} {o.release![0] < 0 ? "left" : "right"} of middle stump</span>
                {o.stride && <span><em>Stride</em> {o.stride[0].toFixed(2)} m</span>}
                {o.popping && <span><em>Front heel</em> {o.popping[0] >= 0 ? `${cmv(o.popping[0])} behind the line` : `${cmv(o.popping[0])} over the line`} ± {cmv(o.popping[1])}</span>}
                {o.stature && <span><em>Height</em> {o.stature[0].toFixed(2)} m</span>}
                {o.runup && <span><em>Run-up</em> {Math.round(o.runup[0])} km/h</span>}
                {meta.track && <span><em>Ball</em> {Math.round(meta.track.kmh)} km/h</span>}
                <button type="button" className="btn sm" onClick={() => withArm(() => setPitch("view"))}><ICube size={14} /> See it in 3D</button>
              </>); })()
              : autoPitch === "running" ? <span><span className="pulse" /> Finding the pitch in this clip and measuring on it: nothing to mark.</span>
              : <span>The crease lines at the bowler's end could not be made out in this clip, so there is nothing of known size to measure against. A clip from behind the bowler's arm with the bowling and popping creases clear in the picture measures itself: release point, feet, stride and height in real metres.</span>}
          </div>
        )}
        <div className="an-grid">
          <div className="stack">
            <div className="card player" ref={playerRef} tabIndex={-1}>
              <ErrorBoundary label="The video player"><FramePlayer id={id} result={result} frame={frame} overlay={overlay} selMetric={selMetric} hud={cur} /></ErrorBoundary>
              <div className="controls">
                <div className="ctrl-group">
                  <button className="btn icon play" onClick={() => setPlaying((p) => !p)} title="Play / pause (space)" aria-label={playing ? "Pause" : "Play"}>{playing ? <IPause size={16} /> : <IPlay size={16} />}</button>
                  <button className="btn icon" onClick={() => { setPlaying(false); setFrame((f) => Math.max(f0, f - 1)); }} title="Previous frame (←)" aria-label="Previous frame"><IPrev size={17} /></button>
                  <button className="btn icon" onClick={() => { setPlaying(false); setFrame((f) => Math.min(f1 - 1, f + 1)); }} title="Next frame (→)" aria-label="Next frame"><INext size={17} /></button>
                </div>
                <div className="ctrl-group">
                  <div className="seg" title="Playback speed" role="group" aria-label="Playback speed">
                    {[0.125, 0.25, 0.5, 1].map((s) => (
                      <button key={s} className={speed === s ? "on" : ""} aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s === 1 ? "1×" : `${s === 0.125 ? "⅛" : s === 0.25 ? "¼" : "½"}×`}</button>
                    ))}
                  </div>
                  <button className={`btn sm ${loop ? "active" : ""}`} aria-pressed={loop} onClick={() => setLoop((l) => !l)} title="Loop the delivery stride">Loop</button>
                </div>
                <div className="ctrl-group ctrl-view">
                  <div className="seg" role="group" aria-label="Overlays">
                    <button className={overlay.skeleton ? "on" : ""} aria-pressed={overlay.skeleton} onClick={() => setOverlay((o) => ({ ...o, skeleton: !o.skeleton }))}>Skeleton</button>
                    <button className={overlay.angles ? "on" : ""} aria-pressed={overlay.angles} onClick={() => setOverlay((o) => ({ ...o, angles: !o.angles }))}>Angles</button>
                    <button className={overlay.trail ? "on" : ""} aria-pressed={overlay.trail} onClick={() => setOverlay((o) => ({ ...o, trail: !o.trail }))}>Wrist trail</button>
                  </div>
                  <span className="frame-readout" title={`Time from ball release${(result.options.slowmo_factor || 1) > 1 ? " (real, filmed time)" : ""}`}>f {frame} · {relMs(result, i)}</span>
                </div>
              </div>
              <Timeline result={result} frame={frame} onSeek={(f) => { setPlaying(false); setFrame(f); }} onSetEvent={setEvent} edited={edited} id={id} busy={busy} />
              {edited.length > 0 && (
                <div className="edited-row">
                  <span className="chip watch">You moved: {edited.map((k) => EVENTS.find((e) => e.key === k)?.short).join(", ")}</span>
                  {(() => {
                    const moved = EVENTS.filter((e) => result.events[e.key]?.method === "constrained").map((e) => e.short);
                    return moved.length > 0 && <span className="faint" style={{ fontSize: 12.5 }}>{moved.join(", ")} moved too, to keep the delivery in order</span>;
                  })()}
                  <button className="btn sm ghost" disabled={busy} onClick={resetEdits}>Reset to automatic</button>
                </div>
              )}
            </div>
          </div>
          <div className="stack">
            <ErrorBoundary label="The 3D viewer">
              <Suspense fallback={<div className="card viewer"><div className="viewer-stage" style={{ display: "grid", placeItems: "center" }}><div className="spinner" /></div></div>}>
                <Viewer3D id={id} result={result} frame={frame} playing={playing}
                  onTogglePlay={() => setPlaying((p) => !p)} onSeek={(f) => { setPlaying(false); setFrame(f); }} />
              </Suspense>
            </ErrorBoundary>
            <FrameCard result={result} frame={frame} onOpen={() => setTab("frame")} onConfirm={setEvent} busy={busy} />
            <PaceCard id={id} result={result} meta={meta} frame={frame} onSeek={(f) => { setPlaying(false); setFrame(f); }} onMeta={setMeta} flash={flash} />
            {MODE === "browser" && <PairCard id={id} meta={meta} result={result} go={go} onMeta={setMeta} flash={flash} />}
            {MODE === "browser" && <CreaseCard id={id} result={result} meta={meta} onSeek={(f) => { setPlaying(false); setFrame(f); }} onMeta={setMeta} flash={flash} />}
          </div>
        </div>

        <div className="card card-pad" style={{ marginTop: 18, scrollMarginTop: 70 }} ref={tabsRef}>
          <div className="tabs" role="tablist" aria-label="Analysis details" onKeyDown={(e) => {
            // arrow keys move between tabs (only the selected tab is in the Tab order)
            const i = TABS.findIndex(([k]) => k === tab);
            const to = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length
              : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
            if (to < 0) return;
            e.preventDefault();
            setTab(TABS[to][0]);
            document.getElementById(`tab-${TABS[to][0]}`)?.focus();
          }}>
            {TABS.map(([k, l]) => (
              <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="tab-panel" tabIndex={tab === k ? 0 : -1}
                className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>
          <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
          <ErrorBoundary label="This tab">
          {tab === "coach" && <CoachingPanel result={result} ins={ins} armPending={askArm} onJump={(k) => jumpTo(k as EventKey)} age={ins?.player?.age_group} style={ins?.player?.style} />}
          {tab === "metrics" && <MetricsPanel result={result} selected={selMetric} onSelect={(k, evKey) => {
            const on = k !== selMetric;
            setSelMetric(on ? k : null);
            const e = evKey ? result.events[evKey as EventKey] : null;
            if (e) { setPlaying(false); setFrame(e.frame); }
            // show it: the video is usually far above the tabs (a whole screen or more on a phone)
            const r = playerRef.current?.getBoundingClientRect();
            if (on && r && (r.bottom < 120 || r.top > window.innerHeight - 160)) scrollToEl(playerRef.current);
          }} />}
          {tab === "charts" && <Charts result={result} frame={frame} onSeek={(f) => { setPlaying(false); setFrame(f); }} />}
          {tab === "frame" && <Inspector result={result} frame={frame} onSetEvent={setEvent} busy={busy} />}
          {tab === "plan" && (askArm ? <div className="notice warn"><IAlert size={16} /> <div>The plan is built from what this action needs, and that depends on which arm bowls. Answer the question at the top of the page first.</div></div>
            : ins ? <PlanPanel id={id} ins={ins} onUpload={uploadRetest} />
            : insErr ? (
              <div className="notice warn"><IAlert size={16} /> <div>Couldn't build the practice plan ({insErr}). <button className="btn sm" onClick={() => setInsTry((n) => n + 1)}>Try again</button></div></div>
            ) : <div className="skeleton-box" style={{ height: 240 }} />)}
          {tab === "settings" && <Settings id={id} result={result} busy={busy} onRecompute={recompute} onRerun={rerun}
            playerId={meta.player_id ?? null} onAssign={assignPlayer} />}
          </ErrorBoundary>
          </div>
        </div>
      </main>
      {bio && result && meta && (
        <Suspense fallback={null}>
          <BioReplay id={id} result={result} name={meta.name ?? "delivery"} onArm={confirmArm} busy={busy} others={others.map((m) => ({ id: m.id, name: m.name ?? "delivery" }))} onClose={() => { setBio(false); requestAnimationFrame(() => bioBtn.current?.focus({ preventScroll: true })); }} />
        </Suspense>
      )}
      {face && result && meta && (
        <Suspense fallback={null}>
          <FaceIt result={result} name={meta.name ?? "delivery"} pace={meta.pace} track={meta.track} onClose={() => { setFace(false); requestAnimationFrame(() => faceBtn.current?.focus({ preventScroll: true })); }} />
        </Suspense>
      )}
      {track && result && meta && (
        <Suspense fallback={null}>
          <BallTracker id={id} result={result} meta={meta} name={meta.name ?? "delivery"} onMeta={setMeta} flash={flash}
            onFace={() => { setTrack(false); setFace(true); }} onNext={(n) => go(`/a/${n}/track`)} onRest={meta.player_id ? () => go(`/p/${meta.player_id}`) : undefined}
            onClose={() => { setTrack(false); if (openTrack) go(`/a/${id}`); requestAnimationFrame(() => trackBtn.current?.focus({ preventScroll: true })); }} />
        </Suspense>
      )}
      {pitch === "marks" && result && meta && (
        <Suspense fallback={null}>
          <BallTracker id={id} result={result} meta={meta} name={meta.name ?? "delivery"} onMeta={setMeta} flash={flash} onFace={() => undefined}
            onPitch={async (rec) => {
              try { setMeta(await api.patch(id, { onpitch: { v: 1, ...rec, release: null, releaseSigma: null, front: null, back: null, stride: null, stature: null, popping: null, runup: null } })); setPitch("view"); }
              catch (e) { flash((e as Error).message, true); }
            }}
            onClose={() => { setPitch(null); requestAnimationFrame(() => pitchBtn.current?.focus({ preventScroll: true })); }} />
        </Suspense>
      )}
      {pitch === "view" && result && meta?.onpitch && (
        <Suspense fallback={null}>
          <OnPitch3D id={id} result={result} meta={meta} name={meta.name ?? "delivery"} onMeta={setMeta} flash={flash}
            others={others.filter((m) => m.onpitch?.release && meta.player_id && m.player_id === meta.player_id).map((m) => ({ id: m.id, name: m.name ?? "delivery", rec: m.onpitch! }))}
            onRemark={() => setPitch("marks")}
            onClose={() => { setPitch(null); requestAnimationFrame(() => pitchBtn.current?.focus({ preventScroll: true })); }} />
        </Suspense>
      )}
      <SiteFooter compact />
      <div className="sr-only" role="status" aria-live="polite">{toast?.text ?? (busy ? "Updating the results…" : "")}</div>
      {toast && <div className={`toast ${toast.error ? "error" : ""}`} aria-hidden="true">{toast.text}</div>}
    </>
  );
}
