import type { AnalysisResult, EventKey } from "../types";
import { EVENTS, EVENT_HEX } from "../lib/constants";
import { frameReading, notDelivery } from "../lib/shown";
import { fmt, realSec, unitLabel } from "../lib/format";
import { IChevronRight } from "./Icons";

const KEYS_SIDE = ["front_knee_2d", "elbow_flexion_2d", "trunk_angle_2d", "bowling_arm_elevation"];
// (hip-shoulder separation is not here: one camera read 20° for a true 0 on rendered bowlers)
const KEYS_REAR = ["trunk_angle_2d", "bowling_arm_elevation", "bowling_wrist_height_pct"];

export default function FrameCard({ result, frame, onOpen, onConfirm, busy }: {
  result: AnalysisResult; frame: number; onOpen: () => void; onConfirm: (k: EventKey, f: number) => void; busy: boolean;
}) {
  const t = Math.max(0, Math.min(result.frames.end - result.frames.start - 1, frame - result.frames.start));
  const rel = result.events.br ? realSec(result.frames.times[t] - result.events.br.time, result.options.slowmo_factor) : null;
  // below ~90 distinct frames a second the elbow isn't measurable (as on the video overlay): show the wrist height instead
  const elbowOk = result.fps_real * (1 - (result.quality.repeated_frames ?? 0)) >= 90;
  const keys = result.view.view === "side_on"
    ? (elbowOk ? KEYS_SIDE : KEYS_SIDE.map((k) => (k === "elbow_flexion_2d" ? "bowling_wrist_height_pct" : k)))
    : KEYS_REAR;
  // a clip that is not a delivery has no release to read against: the frame's angles are shown, not as key moments
  const notDel = notDelivery(result);
  const atEvent = EVENTS.find((e) => result.events[e.key]?.frame === frame);
  // Foot contacts that were estimated (or are hard to see from this camera angle) can be confirmed on the frame
  // the foot really lands: offer it whenever the player is near one (~0.15 s), not only exactly on it.
  const near = Math.max(2, Math.round(0.15 * result.fps_real));   // 0.15 s of real time, in video frames
  const contact = EVENTS.filter((e) => e.key === "bfc" || e.key === "ffc").map((e) => ({ e, info: result.events[e.key] }))
    .filter(({ info }) => info && info.method !== "user"
      && (info.method === "timing_prior" || info.method === "constrained" || result.view.view !== "side_on")
      && Math.abs(info.frame - frame) <= near)
    .sort((a, b) => Math.abs(a.info!.frame - frame) - Math.abs(b.info!.frame - frame))[0];
  return (
    <div className="card card-pad">
      <div className="row wrap" style={{ marginBottom: 12, gap: 8 }}>
        <div role="heading" aria-level={2} className="card-title" style={{ margin: 0 }}>At this frame</div>
        <span className="chip mono">f {frame}</span>
        {!notDel && rel !== null && Math.round(rel * 1000) !== 0 && <span className="chip mono">{`${rel > 0 ? "+" : "−"}${Math.abs(Math.round(rel * 1000))} ms vs release`}</span>}
        {atEvent && !notDel && <span className="chip" style={{ borderColor: EVENT_HEX[atEvent.key], color: "#fff" }}><span className="dot" style={{ background: EVENT_HEX[atEvent.key] }} />{atEvent.label}</span>}
        {contact && (
          <button className="btn sm" disabled={busy} onClick={() => onConfirm(contact.e.key, frame)}
            title="Use this frame if the foot lands exactly here, so the stride timings are measured">
            {contact.info!.frame === frame ? `✓ Confirm ${contact.e.short} here` : `Set ${contact.e.short} here (estimate: f ${contact.info!.frame})`}
          </button>
        )}
        <div className="grow" />
        <button className="btn sm ghost" onClick={onOpen}>All values <IChevronRight size={13} /></button>
      </div>
      <div className="frame-mini">
        {keys.map((k) => frameReading(result, k, frame)).map((r, i) => r && (
          <div key={keys[i]} className="fm" style={{ opacity: r.est ? 0.6 : 1 }} title={r.help + (r.est ? " (3D estimate for this camera view)" : "")}>
            <div className="fm-v">{r.approx && r.value !== null ? "≈" : ""}{fmt(r.value, 0)}{r.unit === "deg" ? "°" : <small>{unitLabel(r.unit)}</small>}</div>
            <div className="fm-l">{r.label}{r.est && " · est."}</div>
          </div>
        ))}
      </div>
      {notDel && <div className="faint" style={{ fontSize: 12.5, marginTop: 10 }}>This does not look like a bowling delivery: these are the angles of the person followed at this frame, not readings of a delivery.</div>}
    </div>
  );
}
