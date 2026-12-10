import { useEffect, useMemo, useRef, useState } from "react";
import { MODE, api } from "../api";
import { LENGTHS, lengthName } from "../lib/flight";
import { STUMP_X } from "../lib/camcal";
import { STUMP_H, STUMPS_W, BALL_R } from "../lib/flight";
import { DATE_LOCALE } from "../lib/format";
import { summarise, days, mapWords, lineKey, LINE_LABEL, releaseSummary, sinceLast, offWides, TARGETS, targetHits, targetZone, type TargetKey, releaseWords, mapCsv, movement, movementCount, type MapBall, type MapSummary } from "../lib/pitchmap";
import { renderMapCard } from "../lib/mapCard";
import { IAlert, IDownload, IUpload, IX } from "./Icons";

const BAND_CSS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6"];
const FAR = 14;   // metres of pitch shown from the batter's stumps

/** Every tracked ball of a player on one pitch: the pitch map, the lengths and lines, the speeds and the stumps. */
/** Deliveries filmed from behind or in front whose ball has not been tracked yet: a way in to each. */
type Rest = { run: { i: number; n: number; frac: number } | null; said: string | null; all: () => void; stop: () => void };
/** "Track them with no help": each ball is looked for with the camera of a delivery already marked from the same spot.
 * (Held by the map itself, so what it found is still said when the first balls arrive and the card is redrawn.) */
function useTrackRest(list: { id: string; name: string }[], onChanged?: () => void): Rest {
  const [run, setRun] = useState<{ i: number; n: number; frac: number } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const all = async () => {
    stop.current = false; setSaid(null);
    const ids = list.map((u) => u.id);
    let got = 0, noCam = 0, tried = 0;
    try {
      const { trackUnaided } = await import("../lib/autoball");
      for (let i = 0; i < ids.length && !stop.current; i++) {
        setRun({ i, n: ids.length, frac: 0 });
        const r = await trackUnaided(ids[i], await api.list(), (f) => setRun({ i, n: ids.length, frac: f }), () => stop.current).catch(() => ({ ok: false as const, why: "not-found" as const }));
        if (r.ok) got++; else if (r.why === "no-camera") noCam++;
        if (r.ok || r.why !== "stopped") tried++;
      }
      setSaid(tried === 0 ? null : got === 0 && noCam === tried ? "The pitch could not be found with no help in any of these, and none has a delivery of the same bowler with its pitch marked from the same spot: track one by hand first, then try again."
        : `${got} of ${tried} tracked${got > 0 ? " (dashed dots on the map until you have checked them)" : ""}.${tried - got > 0 ? ` The other ${tried - got} need${tried - got === 1 ? "s" : ""} your taps: pick ${tried - got === 1 ? "it" : "one"} below.` : ""}`);
    } catch (e) { setSaid((e as Error).message); }
    setRun(null);
    if (got > 0) onChanged?.();
  };
  return { run, said, all: () => { void all(); }, stop: () => { stop.current = true; } };
}
function Untracked({ list, go, rest }: { list: { id: string; name: string }[]; go: (to: string) => void; rest: Rest }) {
  const { run, said, all } = rest;
  if (!list.length && !said) return null;
  if (!list.length) return <div className="smap-todo"><p role="status">{said}</p></div>;
  return (
    <div className="smap-todo">
      <p><b>{list.length}</b> {list.length === 1 ? "delivery" : "deliveries"} filmed from behind or in front {list.length === 1 ? "has" : "have"} no ball track yet. Pick one to track its ball: a few taps on the stumps, then Seamly follows it. With the phone left where it was, the next ball reuses the same pitch.</p>
      <ul>
        {list.slice(0, 6).map((u) => <li key={u.id}><button type="button" className="link-btn" onClick={() => go(`/a/${u.id}/track`)}>{u.name}</button></li>)}
        {list.length > 6 && <li className="faint">and {list.length - 6} more</li>}
      </ul>
      {MODE === "browser" && (
        <div className="row wrap smap-auto">
          {run ? <>
            <span role="status">Looking for the ball in delivery {run.i + 1} of {run.n}… {Math.round(run.frac * 100)}%</span>
            <button type="button" className="btn sm ghost" onClick={rest.stop}>Stop</button>
          </> : <button type="button" className="btn sm" onClick={all} title="Uses the pitch already marked on a delivery filmed from the same spot; keeps a ball only when its flight fits tightly">Track {list.length === 1 ? "it" : `all ${list.length}`} with no help</button>}
          {said && !run && <span className="faint" role="status">{said}</span>}
        </div>
      )}
    </div>
  );
}

/** "Share": the pitch map as one image, previewed, then shared (phones) or saved as a PNG. */
function MapShare({ balls, s, batter, name, when, target }: { balls: MapBall[]; s: MapSummary; batter: "right" | "left"; name?: string; when: string | null; target?: TargetKey | null }) {
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<{ blob: Blob; url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hideName, setHideName] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  const make = async (hide = hideName) => {
    setBusy(true); setErr(null);
    try {
      const blob = await renderMapCard(balls, s, { name: hide ? null : name, when, batter, target });
      setCard((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) }; });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const close = () => { setCard((c) => { if (c) URL.revokeObjectURL(c.url); return null; }); openRef.current?.focus(); };
  const open = !!card;
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const file = card ? new File([card.blob], "seamly-pitch-map.png", { type: "image/png" }) : null;
  const canShare = !!file && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] });
  const share = async () => {
    if (!file) return;
    try { await navigator.share({ files: [file], title: "Seamly pitch map" }); }
    catch (e) { if ((e as Error).name !== "AbortError") setErr("Sharing didn't work here. Use Save image instead."); }
  };
  const save = () => {
    if (!card) return;
    const a = document.createElement("a");
    a.href = card.url; a.download = "seamly-pitch-map.png";
    document.body.appendChild(a); a.click(); a.remove();
  };
  return (
    <>
      <button ref={openRef} type="button" className="btn sm" onClick={() => make()} disabled={busy} title="The pitch map as one image, to send on">
        {busy ? <div className="spinner sm" /> : <IUpload size={14} />} Share
      </button>
      {err && !card && <span className="faint" role="alert" style={{ fontSize: 12 }}><IAlert size={13} /> {err}</span>}
      {card && (
        <div className="share-overlay" role="dialog" aria-modal="true" aria-label="Pitch map image" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="share-sheet card">
            <div className="row" style={{ marginBottom: 10 }}>
              <b className="grow">Pitch map image</b>
              <button ref={closeRef} type="button" className="btn ghost sm icon" onClick={close} aria-label="Close"><IX size={16} /></button>
            </div>
            <img src={card.url} alt={`Pitch map of ${s.balls} tracked ${s.balls === 1 ? "ball" : "balls"}`} />
            {name && (
              <label className="pick" style={{ marginTop: 10, paddingLeft: 0 }}>
                <input type="checkbox" checked={hideName} onChange={(e) => { if (busy) return; setHideName(e.target.checked); void make(e.target.checked); }} /> Hide the name
              </label>
            )}
            {err && <div className="notice error" role="alert" style={{ marginTop: 10 }}><IAlert size={16} /> <div>{err}</div></div>}
            <div className="row wrap" style={{ gap: 8, marginTop: 12, justifyContent: "flex-end" }}>
              {canShare && <button type="button" className="btn primary" onClick={share}><IUpload size={15} /> Share</button>}
              <button type="button" className={`btn ${canShare ? "" : "primary"}`} onClick={save}><IDownload size={15} /> Save image</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function SessionMap({ balls, go, untracked = [], name, onChanged }: { balls: MapBall[]; go: (to: string) => void; untracked?: { id: string; name: string }[]; name?: string; onChanged?: () => void }) {
  const rest = useTrackRest(untracked, onChanged);
  const [day, setDay] = useState<string>("all");
  const [batter, setBatter] = useState<"right" | "left">(() => {
    try { return localStorage.getItem("seamly-batter") === "left" ? "left" : "right"; } catch { return "right"; }
  });
  const [hover, setHover] = useState<string | null>(null);
  const [target, setTarget] = useState<TargetKey | "">(() => {
    try { const v = localStorage.getItem("seamly-target"); return TARGETS.some((t) => t.key === v) ? (v as TargetKey) : ""; } catch { return ""; }
  });
  const ds = useMemo(() => days(balls), [balls]);
  const shown = useMemo(() => (day === "all" ? balls : balls.filter((b) => new Date(b.created * 1000).toDateString() === day)), [balls, day]);
  const s = useMemo(() => summarise(shown, batter), [shown, batter]);
  if (!s) {
    return untracked.length ? (
      <section className="card card-pad smap-card" aria-labelledby="smap-title">
        <div role="heading" aria-level={2} id="smap-title" className="card-title">Pitch map</div>
        <p className="faint" style={{ fontSize: 13, margin: "8px 0 0" }}>Where every ball pitched, how fast it was and whether it would have hit the stumps, once the ball is tracked.</p>
        <Untracked list={untracked} go={go} rest={rest} />
      </section>
    ) : null;
  }
  const pick = (b: "right" | "left") => { setBatter(b); try { localStorage.setItem("seamly-batter", b); } catch { /* private window */ } };

  const W = 190, H = 330, WX = 2.4, m = (H - 34) / FAR, cx = W / 2, top = 18;
  const X = (x: number) => cx + Math.max(-1.5, Math.min(1.5, x)) * m * WX, Y = (len: number) => top + Math.max(-0.4, Math.min(FAR, len)) * m;
  const dateOf = (key: string) => new Date(key).toLocaleDateString(DATE_LOCALE, { day: "numeric", month: "short" });
  const words = mapWords(s);
  const unchecked = shown.filter((b) => b.unchecked).length;
  const atStumps = shown.filter((b) => typeof b.atX === "number" && typeof b.height === "number");
  const rel = releaseSummary(shown);
  const zone = target ? targetZone(target, batter) : null, hits = target ? targetHits(shown, target, batter) : null;
  const aim = (v: string) => { setTarget(v as TargetKey | ""); try { localStorage.setItem("seamly-target", v); } catch { /* private window */ } };
  // (a ball kept with nobody looking opens in the tracker, to be checked)
  const open = (b: MapBall) => (b.unchecked ? `/a/${b.id}/track` : `/a/${b.id}`);
  const wides = offWides(shown, batter);
  const mv = movementCount(shown, batter);
  const mvParts = [mv.awayAir ? `${mv.awayAir} swung away` : "", mv.inAir ? `${mv.inAir} swung in` : "", mv.awayPitch ? `${mv.awayPitch} moved away off the pitch` : "", mv.inPitch ? `${mv.inPitch} moved in off the pitch` : ""].filter(Boolean);
  const since = sinceLast(balls, day === "all" ? null : day);
  const hv = hover ? shown.find((b) => b.id === hover) : null;
  return (
    <section className="card card-pad smap-card" aria-labelledby="smap-title">
      <div className="row wrap smap-head">
        <div role="heading" aria-level={2} id="smap-title" className="card-title">Pitch map</div>
        <div className="row wrap smap-tools">
          {ds.length > 1 && (
            <select className="input sm" aria-label="Which day" value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="all">All {balls.length} balls</option>
              {ds.map((d) => <option key={d.key} value={d.key}>{dateOf(d.key)} ({d.n})</option>)}
            </select>
          )}
          {s.pitched > 0 && <MapShare balls={shown} s={s} batter={batter} name={name} target={target || null} when={day === "all" ? (ds.length === 1 ? dateOf(ds[0].key) : null) : dateOf(day)} />}
          <div className="seg" role="group" aria-label="Batter">
            <button type="button" className={batter === "right" ? "on" : ""} aria-pressed={batter === "right"} onClick={() => pick("right")}>Right-hander</button>
            <button type="button" className={batter === "left" ? "on" : ""} aria-pressed={batter === "left"} onClick={() => pick("left")}>Left-hander</button>
          </div>
        </div>
      </div>
      <div className="smap-grid">
        <div className="smap-pic">
          <svg viewBox={`0 0 ${W} ${H}`} className="trk-map smap" role="img" aria-label={`Pitch map of ${s.pitched} tracked ${s.pitched === 1 ? "ball" : "balls"}`}>
            <rect x={X(-1.5)} y={top - 0.4 * m} width={3 * m * WX} height={(FAR + 0.4) * m} className="strip" />
            {LENGTHS.map((b, i) => <rect key={b.name} x={X(-1.5)} y={Y(b.from)} width={3 * m * WX} height={(b.to - b.from) * m} fill={BAND_CSS[i]} opacity={0.2} />)}
            {LENGTHS.map((b) => <text key={b.name} x={X(-1.5) + 3} y={Y(b.from) + 9} className="band">{b.name}</text>)}
            <g className="crease"><line x1={X(-1.32)} y1={Y(0)} x2={X(1.32)} y2={Y(0)} /><line x1={X(-1.5)} y1={Y(1.22)} x2={X(1.5)} y2={Y(1.22)} /></g>
            {[-STUMP_X, 0, STUMP_X].map((sx) => <circle key={sx} cx={X(sx)} cy={Y(0)} r={1.8} className="stump" />)}
            {zone && <rect x={X(zone.x0)} y={Y(zone.from)} width={X(zone.x1) - X(zone.x0)} height={(zone.to - zone.from) * m} className="target" />}
            {s.group && <ellipse cx={X(s.group.centre[0])} cy={Y(s.group.centre[1])} rx={Math.max(3, s.group.line * m * WX)} ry={Math.max(3, s.group.length * m)} className="group" />}
            {shown.filter((b) => b.length !== null && b.line !== null).map((b) => (
              <circle key={b.id} cx={X(b.line!)} cy={Y(b.length!)} r={hover === b.id ? 4.6 : 3.4}
                className={`dot ${b.hitting === "hitting" ? "hitting" : ""} ${b.unchecked ? "unchecked" : ""}`} tabIndex={0} role="link"
                aria-label={`${b.name ?? "Delivery"}: ${Math.round(b.kmh)} km/h, pitched ${b.length!.toFixed(1)} metres from the stumps`}
                onMouseEnter={() => setHover(b.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(b.id)} onBlur={() => setHover(null)}
                onClick={() => go(open(b))} onKeyDown={(e) => { if (e.key === "Enter") go(open(b)); }} />
            ))}
            <text x={4} y={9} className="cap">batter's stumps · width ×{WX}</text>
            <text x={4} y={H - 4} className="cap">towards the bowler</text>
          </svg>
          <p className="faint smap-hover" aria-live="polite">
            {hv ? `${hv.name ?? "Delivery"}: ${Math.round(hv.kmh)} km/h${hv.length !== null ? `, ${hv.length.toFixed(1)} m` : ""}${hv.line !== null ? `, ${LINE_LABEL[lineKey(hv.line, batter)].toLowerCase()}` : ""}`
              : "Each dot is a tracked ball: pick one to open it. Filled dots were hitting the stumps."}
          </p>
        </div>
        <div className="smap-side">
          <dl className="speed-stats">
            <div><dt>Balls tracked</dt><dd><span className="pace-big sm">{s.balls}</span></dd></div>
            <div><dt>Average</dt><dd><span className="pace-big sm">{Math.round(s.kmh.mean)}<small> km/h</small></span></dd></div>
            {s.balls > 1 && <div><dt>Fastest</dt><dd><span className="pace-big sm">{Math.round(s.kmh.best)}<small> km/h</small></span></dd></div>}
          </dl>
          {s.pitched > 0 && <>
            <h3 className="smap-h">Length</h3>
            <ul className="smap-bars">
              {s.bands.map((b, i) => (
                <li key={b.name}><span>{b.name}</span><i><b style={{ width: `${b.pct}%`, background: BAND_CSS[i] }} /></i><em>{b.n}</em></li>
              ))}
            </ul>
            <h3 className="smap-h">Line <small className="faint">to a {batter}-hander</small></h3>
            <ul className="smap-bars">
              {s.lines.map((l) => (
                <li key={l.key}><span>{LINE_LABEL[l.key]}</span><i><b style={{ width: `${l.pct}%` }} /></i><em>{l.n}</em></li>
              ))}
            </ul>
          </>}
          {s.pitched > 0 && (
            <div className="smap-target">
              <label htmlFor="smap-target" className="smap-h">Target</label>
              <select id="smap-target" className="input sm" value={target} onChange={(e) => aim(e.target.value)}>
                <option value="">None</option>
                {TARGETS.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
              </select>
              {hits && <p className="smap-note"><b>{hits.hit} of {hits.n}</b> landed in it ({Math.round((100 * hits.hit) / hits.n)}%){hits.near > 0 ? `; ${hits.near} more within the tracker's own doubt of the edge` : ""}. The box on the map is the target.</p>}
            </div>
          )}
          {s.called > 0 && (
            <p className="smap-note"><b>{s.hitting} of {s.called}</b> would have hit the stumps{s.close > 0 ? ` (${s.close} too close to call)` : ""}.</p>
          )}
          {mv.n >= 2 && <p className="smap-note">Movement, to a {batter}-hander: {mvParts.length ? <>{mvParts.join(", ")}; <b>{mv.straight} of {mv.n}</b> went straight on.</> : <>all {mv.n} went straight on, within what can be told.</>}</p>}
          {wides.n > 0 && <p className="smap-note"><b>{wides.n} of {wides.of}</b> passed outside the off-side wide line (more than 89 cm from middle stump, the one-day guideline).</p>}
          {words && <p className="smap-note">{words}</p>}
          {since && <p className="smap-note"><b>{dateOf(since.day)} against {dateOf(since.before)}</b> ({since.n} balls, {since.nBefore} before): {since.text}</p>}
          {unchecked > 0 && <p className="faint smap-note">{unchecked} of these {unchecked === 1 ? "was" : "were"} tracked with no help and not checked since (dashed dots). Pick one to open it in the tracker: if the marks sit on the ball, keep it.</p>}
          {s.pitched < 3 && <p className="faint smap-note">Track the ball on {3 - s.pitched} more {3 - s.pitched === 1 ? "delivery" : "deliveries"} to see how tightly they are grouped.</p>}
        </div>
      </div>
      {(atStumps.length > 0 || rel) && (
        <div className="smap-views">
          {atStumps.length > 0 && (() => {
            // the batter's wicket from the bowler's end: 110 px to the metre, 85 cm either side, up to head height
            const BW = 190, BH = 172, k = 110, bx = BW / 2, gy = BH - 20;
            const BX = (x: number) => bx + Math.max(-0.82, Math.min(0.82, x)) * k, BY = (y: number) => gy - Math.max(0.02, Math.min(1.36, y)) * k;
            return (
              <svg viewBox={`0 0 ${BW} ${BH}`} className="trk-wicket smap-bee" role="img" aria-label={`Where ${atStumps.length} tracked ${atStumps.length === 1 ? "ball" : "balls"} passed the batter's stumps`}>
                <line x1={0} y1={gy} x2={BW} y2={gy} className="ground" />
                {[-STUMP_X, 0, STUMP_X].map((sx) => <rect key={sx} x={BX(sx) - 0.019 * k} y={BY(STUMP_H)} width={0.038 * k} height={STUMP_H * k} rx={1.5} className="stump" />)}
                <rect x={BX(-STUMP_X) - 0.019 * k} y={BY(STUMP_H) - 2.5} width={(STUMPS_W + 0.038) * k} height={2.5} className="stump" />
                {atStumps.map((b) => (
                  <circle key={b.id} cx={BX(b.atX!)} cy={BY(b.height!)} r={hover === b.id ? BALL_R * k + 1.6 : BALL_R * k}
                    className={`ball ${b.hitting ?? "missing"}`} opacity={hover && hover !== b.id ? 0.45 : 0.95}
                    onMouseEnter={() => setHover(b.id)} onMouseLeave={() => setHover(null)} onClick={() => go(open(b))} />
                ))}
                <text x={4} y={10} className="cap">at the stumps · from the bowler's end</text>
                <text x={4} y={BH - 5} className="cap">{batter === "right" ? "off side" : "leg side"}</text>
                <text x={BW - 4} y={BH - 5} className="cap" textAnchor="end">{batter === "right" ? "leg side" : "off side"}</text>
              </svg>
            );
          })()}
          {rel && (() => {
            // where the hand lets go, from behind the bowler: 62 px to the metre, 1.5 m either side, up to 2.75 m
            const RW2 = 190, RH = 190, k = 62, rx = RW2 / 2, gy = RH - 18;
            const RX = (x: number) => rx + Math.max(-1.45, Math.min(1.45, x)) * k, RY = (y: number) => gy - Math.max(0.05, Math.min(2.7, y)) * k;
            return (
              <svg viewBox={`0 0 ${RW2} ${RH}`} className="trk-wicket smap-bee" role="img" aria-label={`Where the ball left the hand on ${rel.n} tracked ${rel.n === 1 ? "ball" : "balls"}`}>
                <line x1={0} y1={gy} x2={RW2} y2={gy} className="ground" />
                {[1, 2].map((y) => <g key={y}><line x1={0} y1={RY(y)} x2={RW2} y2={RY(y)} className="rule" /><text x={RW2 - 4} y={RY(y) - 2} className="cap" textAnchor="end">{y} m</text></g>)}
                {[-STUMP_X, 0, STUMP_X].map((sx) => <rect key={sx} x={RX(sx) - 0.019 * k} y={RY(STUMP_H)} width={0.038 * k} height={STUMP_H * k} rx={1} className="stump" />)}
                {shown.filter((b) => b.release).map((b) => (
                  <circle key={b.id} cx={RX(b.release![0])} cy={RY(b.release![1])} r={hover === b.id ? 4.4 : 3.2} className="rel" opacity={hover && hover !== b.id ? 0.45 : 0.95}
                    onMouseEnter={() => setHover(b.id)} onMouseLeave={() => setHover(null)} onClick={() => go(open(b))} />
                ))}
                <text x={4} y={10} className="cap">release points · from behind the bowler</text>
              </svg>
            );
          })()}
          {rel && <p className="smap-note smap-rel">{releaseWords(rel)}</p>}
        </div>
      )}
      {shown.length > 1 && (
        <details className="smap-list">
          <summary>Ball by ball</summary>
          <div className="table-scroll">
            <table className="smap-tbl">
              <thead><tr><th>#</th><th>Delivery</th><th>Speed</th><th>Length</th><th>Line</th><th>Movement</th><th>At the stumps</th><th>Let go</th></tr></thead>
              <tbody>
                {shown.map((b, i) => (
                  <tr key={b.id} className={hover === b.id ? "on" : ""} onMouseEnter={() => setHover(b.id)} onMouseLeave={() => setHover(null)}>
                    <td>{i + 1}</td>
                    <td><button type="button" className="link-btn" onClick={() => go(open(b))}>{b.name ?? "Delivery"}</button>{b.unchecked ? <span className="faint"> · not checked</span> : null}</td>
                    <td>{Math.round(b.kmh)} <span className="faint">± {Math.max(1, Math.round(b.kmhSigma))} km/h</span></td>
                    <td>{b.length !== null ? <>{lengthName(b.length)} <span className="faint">{b.length.toFixed(1)} m</span></> : <span className="faint">not seen</span>}</td>
                    <td>{b.line !== null ? LINE_LABEL[lineKey(b.line, batter)] : <span className="faint">not seen</span>}</td>
                    <td>{movement(b, batter).name}</td>
                    <td>{b.hitting === "hitting" ? "Hitting" : b.hitting === "missing" ? "Missing" : b.hitting === "close" ? "Too close to call" : <span className="faint">not reached</span>}{typeof b.height === "number" ? <span className="faint"> {Math.round(b.height * 100)} cm up</span> : null}</td>
                    <td>{b.release ? <>{b.release[1].toFixed(2)} m <span className="faint">{Math.abs(b.release[0]) < 0.05 ? "over middle" : `${Math.round(Math.abs(b.release[0]) * 100)} cm ${b.release[0] < 0 ? "left" : "right"}`}</span></> : <span className="faint">not known</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => {
            const url = URL.createObjectURL(new Blob([mapCsv(shown, batter)], { type: "text/csv;charset=utf-8" }));
            const a = document.createElement("a");
            a.href = url; a.download = `${(name ?? "seamly").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "seamly"}-balls.csv`;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}><IDownload size={13} /> Save as a spreadsheet (CSV)</button>
        </details>
      )}
      <Untracked list={untracked} go={go} rest={rest} />
    </section>
  );
}
