import type { AnalysisResult, EventKey, Insights, PaceRecord } from "../types";
import { fmt } from "../lib/format";
import { backHealthLine, backShort, cameraLine, distinctFps, notDelivery, shownTips } from "../lib/shown";

export { backHealthLine };
import { IArrowRight, ICalendar, IEye } from "./Icons";

export function ScoreRing({ score, grade }: { score: number | null | undefined; grade: string | null | undefined }) {
  const R = 50, C = 2 * Math.PI * R;
  const s = score ?? 0;
  const col = s >= 85 ? "#4ade80" : s >= 70 ? "#3ddc97" : s >= 55 ? "#fbbf24" : "#f87171";
  return (
    <div className="ring" role="img" aria-label={score === null || score === undefined ? "No action score for this clip" : `Action score ${score} out of 100, ${grade}`}>
      <svg viewBox="0 0 118 118" aria-hidden="true">
        <circle cx="59" cy="59" r={R} stroke="var(--c-line-2)" strokeWidth="9" fill="none" />
        {score !== null && score !== undefined && (
          <circle cx="59" cy="59" r={R} stroke={col} strokeWidth="9" fill="none" strokeLinecap="round" strokeDasharray={`${(C * s) / 100} ${C}`} />
        )}
      </svg>
      <div className="val" aria-hidden="true"><div><b>{score ?? "–"}</b><small>{grade ?? "No score"}</small></div></div>
    </div>
  );
}

/**
 * The verdict at the top of an analysis: the score, the one-line summary, the one thing to work on (with its cue)
 * and the few facts that change how to read it (what's working, back health, camera limits).
 */
export function Verdict({ result, ins, pace, armPending = false, onJump, onPlan, onCoaching }: {
  result: AnalysisResult; ins: Insights | null; pace?: PaceRecord | null; armPending?: boolean;
  onJump: (k: EventKey) => void; onPlan: () => void; onCoaching: () => void;
}) {
  const c = result.coaching;
  const s = ins?.summary;
  const fix = s?.fixes[0];
  const p0 = c.priorities[0];
  // the grade is on the ring beside it, so the line leads with the next step itself
  const step = s?.headline.match(/Your next step: (.+?)\.?$/)?.[1];
  const headline = step ? `Next: ${step}.` : s?.headline ?? (p0 ? `Next: ${p0.headline}` : "No clear issues among what this view can measure.");
  const ev = (fix?.event ?? p0?.event)?.split("-").pop() as EventKey | undefined;
  const b = ins?.back_health ?? null;
  const working = s?.working ?? c.strengths;
  // repeated frames add nothing: with many of them the clip's precision is its distinct frame rate (as in Coaching)
  const slow = distinctFps(result) < 90;
  // a clip the engine judged not to be a delivery: no next step, no plan, no strengths, no back-health line
  const notDel = notDelivery(result);
  // nor while the bowling arm is in question: every one of them depends on it
  const quiet = notDel || armPending;
  return (
    <section className="card verdict" aria-labelledby="verdict-title">
      <ScoreRing score={armPending ? null : c.score} grade={armPending ? null : c.grade} />
      <div className="verdict-main">
        <h2 id="verdict-title" className="verdict-headline">{notDel ? "This does not look like a bowling delivery." : armPending ? "First, confirm the bowling arm." : headline}</h2>
        {notDel ? (
          <div className="verdict-fix"><div className="muted">Nothing is rated on this clip. Check the skeleton on the video is on the bowler: if it is on someone else, pick the bowler under Detection & settings, or trim the clip to one delivery.</div></div>
        ) : armPending ? (
          <div className="verdict-fix"><div className="muted">Everything here depends on which arm bowls. Answer the question above and Seamly measures it again in about a second.</div></div>
        ) : fix ? (
          <div className="verdict-fix">
            <div className="muted">{fix.what}</div>
            <div className="cue">“{fix.cue}”</div>
          </div>
        ) : p0 ? (
          <div className="verdict-fix"><div className="cue">“{p0.drill.cue}”</div></div>
        ) : null}
        <div className="verdict-actions">
          {!quiet && <button type="button" className="btn primary sm" onClick={onPlan}><ICalendar size={14} /> 2-week practice plan</button>}
          {!armPending && ev && result.events[ev] && (
            <button type="button" className="btn sm" onClick={() => onJump(ev)} aria-label={`Show me in the video${fix ? `: ${fix.title}` : ""}`}><IEye size={12} /> Show me</button>
          )}
          {!armPending && c.priorities.length > 0 && (
            <button type="button" className="btn ghost sm" onClick={onCoaching}>All coaching <IArrowRight size={13} /></button>
          )}
        </div>
      </div>
      <dl className="verdict-facts">
        {pace && <div><dt>Pace</dt><dd><b>{Math.round(pace.kmh)} km/h</b> <span className="faint">({Math.round(pace.lo)}–{Math.round(pace.hi)})</span></dd></div>}
        {working.length > 0 && !quiet && <div><dt>{working.length > 1 ? "Strengths" : "Strength"}</dt><dd>{working.slice(0, 2).join(" · ")}</dd></div>}
        {b && !quiet && (
          <div><dt>Back health</dt><dd><span className={`dot ${b.overall}`} aria-hidden="true" /> {backHealthLine(b)}</dd></div>
        )}
        <div>
          <dt>Camera</dt>
          <dd title={slow ? shownTips(result)[0] : undefined}>
            {result.view.oblique && <>At an angle to the pitch, so most angles aren't rated: film side-on or from behind the stumps. </>}
            {cameraLine(result)}
          </dd>
        </div>
        {s?.notes.map((n) => <div key={n}><dt>Note</dt><dd>{n}</dd></div>)}
      </dl>
    </section>
  );
}

/** Lower-back technique screen for pace bowlers (never a diagnosis), as a section of the Coaching tab. */
export function BackHealth({ ins }: { ins: Insights }) {
  const b = ins.back_health;
  if (!b) return null;
  return (
    <div>
      <div role="heading" aria-level={3} className="card-title">Back health</div>
      <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{backHealthLine(b)}.</div>
      <div className="stack" style={{ gap: 8 }}>
        {/* checks that couldn't be made share a line per reason (the view, or an estimated contact frame) */}
        {(() => {
          const out = b.checks.filter((c) => c.status === "unknown");
          const reasons = [...new Set(out.map((c) => c.text))];
          return reasons.map((text) => {
            const names = out.filter((c) => c.text === text).map((c, i) => (i ? c.label.charAt(0).toLowerCase() + c.label.slice(1) : c.label));
            return (
              <div key={text} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <span className="dot unknown" style={{ marginTop: 6 }} aria-hidden="true" />
                <div className="faint" style={{ fontSize: 12.5 }}>
                  {names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}: {text.charAt(0).toLowerCase() + text.slice(1)}
                </div>
              </div>
            );
          });
        })()}
        {b.checks.filter((c) => c.status !== "unknown").map((c) => (
          <div key={c.key} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
            <span className={`dot ${c.status}`} style={{ marginTop: 6 }} aria-hidden="true" />
            <span className="sr-only">{backShort(c.status)}: </span>
            <div className="grow">
              <span style={{ fontSize: 13, fontWeight: 600 }}>{c.label}</span>{c.value !== null && <span className="faint"> · {fmt(c.value)}°</span>}
              <div className="faint" style={{ fontSize: 12.5 }}>{c.text}</div>
            </div>
          </div>
        ))}
      </div>
      {b.advice.map((a) => <p key={a} className="faint" style={{ fontSize: 12.5, margin: "10px 0 0" }}>{a}</p>)}
      <p className="faint" style={{ fontSize: 11.5, margin: "8px 0 0" }}>{b.disclaimer}</p>
    </div>
  );
}
