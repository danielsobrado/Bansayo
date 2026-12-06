import {GATES, JOINTS, number, type Frame, type LegTrace} from "./trace";
function Leg({side, leg}: {side:string; leg:LegTrace|null|undefined}) {
  return <section className="recognition-leg"><h3>{side}</h3>{leg ? <>
    <strong>{leg.before} → {leg.after}</strong><p className="mono">{leg.reason}</p>
    <dl><dt>Knee angle</dt><dd>{number(leg.knee_angle_deg,1)}°</dd>
      <dt>Knee drop / torso</dt><dd>{number(leg.knee_drop)}</dd>
      <dt>Ankle lift / torso</dt><dd>{number(leg.ankle_lift)}</dd>
      <dt>Support drop / torso</dt><dd>{number(leg.support_drop)}</dd>
      <dt>Attempt duration</dt><dd>{number(leg.elapsed_ms,0)} ms</dd></dl>
    <div className="recognition-gates">{GATES.map(g=><span key={g} data-pass={leg[g]}>{g}: {leg[g]?"pass":"fail"}</span>)}</div>
  </>:<p>Decision unavailable</p>}</section>;
}
export function DecisionView({frame}:{frame:Frame}) {
  const t=frame.trace;
  return <section className="recognition-panel"><h2>Decision inspector</h2>
    <p className="mono">{t?.reason??"Legacy recording · no trace"} {t?.gap_reset?"· GAP RESET":""}</p>
    <p>{t?.unreliable.length ? "Unreliable: "+t.unreliable.map(i=>JOINTS[i]??i).join(", "):""}</p>
    <Leg side="Left" leg={t?.left}/><Leg side="Right" leg={t?.right}/>
    <details><summary>Recorded thresholds</summary>{t?.thresholds ? <dl>{Object.entries(t.thresholds).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>:<p>Not present; no defaults assumed.</p>}</details>
  </section>;
}
