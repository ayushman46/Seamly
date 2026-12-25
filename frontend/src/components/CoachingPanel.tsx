import { drillsForAge } from "../lib/player";
import type { AnalysisResult, Insights } from "../types";
import { RATING_LABEL } from "../lib/constants";
import { closeShown, notDelivery, refilmAdvice, shownRating, shownTips } from "../lib/shown";
import { IAlert, IBolt, ICheck, IEye, IShield, ITarget } from "./Icons";
import { BackHealth } from "./InsightsCard";

const CAT: Record<string, { label: string; icon: JSX.Element; cls: string }> = {
  pace: { label: "Pace", icon: <IBolt size={13} />, cls: "info" },
  load: { label: "Back load", icon: <IShield size={13} />, cls: "watch" },
  accuracy: { label: "Accuracy", icon: <ITarget size={13} />, cls: "info" },
  legality: { label: "Elbow screen", icon: <IAlert size={13} />, cls: "risk" },
};

const UNIT_SHORT: Record<string, string> = { deg: "°", "% height": "% of height", ms: " ms", cm: " cm" };

export default function CoachingPanel({ result, ins, armPending = false, onJump, age, style }: {
  result: AnalysisResult; ins?: Insights | null; armPending?: boolean; onJump: (eventKey: string) => void; age?: string | null; style?: string | null;
}) {
  const c = result.coaching;
  const close = closeShown(c);
  // a clip the engine judged not to be a delivery: no all-clear, no back-health screen (the banner at the top says why)
  const notDel = notDelivery(result);
  return (
    <div className="coach-grid">
      <div className="stack">
        <div role="heading" aria-level={3} className="card-title">Top priorities</div>
        {c.priorities.length === 0 && notDel && (
          <div className="notice warn"><IAlert size={16} /> <div>Nothing is rated on this clip: it does not look like a bowling delivery. Check the skeleton on the video and pick the bowler under Detection & settings.</div></div>
        )}
        {armPending && !notDel && (
          <div className="notice warn"><IAlert size={16} /> <div>Nothing is rated yet: it all depends on which arm bowls. Answer the question at the top of the page.</div></div>
        )}
        {c.priorities.length === 0 && !notDel && !armPending && (
          <div className="notice ok"><ICheck size={16} /> <div>Nothing stands out beyond what one camera can measure. Add a clip from another angle for a fuller picture.</div></div>
        )}
        {(armPending ? [] : c.priorities).map((p, i) => {
          // the rules come from pace-bowling research: for a spinner, and for a junior (whose notes say a sound
          // action comes before pace), a "pace" point is about the action
          const cat0 = CAT[p.category] ?? CAT.pace;
          const junior = !!age && ["u11", "u13", "u15", "u17", "u19"].includes(age);
          const cat = (style === "spin" || junior) && p.category === "pace" ? { ...cat0, label: "Action" } : cat0;
          const ev = p.event?.split("-").pop();
          return (
            <div key={p.key} className="prio">
              <div className="num">{i + 1}</div>
              <div>
                <div className="row wrap" style={{ gap: 6, marginBottom: 6 }}>
                  <span className={`chip ${p.rating}`} title={p.borderline ? "Just outside the target range, within what one camera can measure: worth a look, not a priority" : undefined}>
                    {RATING_LABEL[p.rating]}{p.borderline ? " · borderline" : ""}
                  </span>
                  {/* most priorities are about pace (or, for juniors, the action): only the other kinds are tagged */}
                  {cat.label !== "Pace" && cat.label !== "Action" && <span className={`chip ${cat.cls}`} title={`Strength of the published evidence: ${p.evidence}`}>{cat.icon} {cat.label}</span>}
                  <div className="grow" />
                  {ev && <button className="btn sm ghost" onClick={() => onJump(ev)} aria-label={`Show in video: ${p.headline}`}><IEye size={12} /> Show in video</button>}
                </div>
                <h4>{p.headline}</h4>
                <div className="muted" style={{ fontSize: 13 }}>{p.why}</div>
                <div className="cue">“{p.drill.cue}”</div>
                <details className="drills-more">
                  <summary>Drills: {p.drill.title.toLowerCase()}</summary>
                  <ul className="drills">{drillsForAge(p.drill.drills, age).map((d) => <li key={d}>{d}</li>)}</ul>
                </details>
              </div>
            </div>
          );
        })}
        {close.length > 0 && !armPending && (
          <div className="close-calls">
            <div role="heading" aria-level={4} className="card-title" style={{ fontSize: 13 }}>Too close to call</div>
            <p className="faint" style={{ fontSize: 12.5, margin: "0 0 8px" }}>
              These readings are just outside their target, but by less than their own typical error, so this clip can't say whether they need work. {refilmAdvice(result)}
            </p>
            <ul className="plain" style={{ margin: 0 }}>
              {close.map((x) => (
                <li key={x.key} className="muted" style={{ fontSize: 13 }}>
                  {x.label}: <b>{Math.round(x.value)}{UNIT_SHORT[x.unit] ?? ` ${x.unit}`}</b>{x.margin !== null ? ` ± ${x.margin}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="stack">
        {ins?.back_health && !notDel && !armPending && <><BackHealth ins={ins} /><div className="divider" /></>}
        <div role="heading" aria-level={3} className="card-title">Get a better reading</div>
        <div className="stack" style={{ gap: 8 }}>
          <ul className="plain" style={{ margin: 0 }}>{shownTips(result).map((t) => <li key={t} className="muted">{t}</li>)}</ul>
        </div>
        <div className="divider" />
        <div role="heading" aria-level={3} className="card-title">Score breakdown</div>
        <p className="faint" style={{ fontSize: 12.5, margin: "0 0 10px" }}>
          {armPending && !notDel ? "Nothing is scored until the bowling arm is confirmed."
            : notDel ? "Nothing is scored on a clip that does not look like a bowling delivery."
            : (c.score === null || c.score === undefined) && c.score_breakdown.length >= 3
            ? "Too many readings are too close to call to give this clip a score."
            : c.score === null || c.score === undefined
            ? "A score needs at least three readings this camera angle measures well. Side-on gives the most; from behind or in front only side-bend is rated. Check the event markers on the timeline, or add a side-on clip."
            : `From the ${c.score_breakdown.length} checkpoints this view measures reliably. It rates the action, not playing level.`}
        </p>
        <div className="stack" style={{ gap: 6 }}>
          {(armPending ? [] : c.score_breakdown).map((b) => (
            <div key={b.key} className="row" style={{ fontSize: 13 }}>
              <span className="grow muted">{b.label}</span>
              <span className={`chip ${shownRating(c, b.key, b.rating).cls}`}>{shownRating(c, b.key, b.rating).label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
