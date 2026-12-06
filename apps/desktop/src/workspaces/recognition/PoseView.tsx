import { EDGES, JOINTS, type Frame, number } from "./trace";
export function PoseView({frame, joint, select}: {frame:Frame; joint:number; select:(i:number)=>void}) {
  const min = frame.trace?.thresholds?.min_confidence;
  const reliable = (i:number) => {
    const p = frame.landmarks[i];
    return !!p && min != null && p[2] >= min;
  };
  const selected = frame.landmarks[joint];
  return <section className="recognition-panel"><h2>Image-space skeleton</h2>
    <svg className="recognition-pose" viewBox={`0 0 ${frame.width} ${frame.height}`} aria-label="Recorded pose">
      {EDGES.map(([a,b]) => {
        const p=frame.landmarks[a], q=frame.landmarks[b];
        return p && q ? <line key={a+":"+b} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]}
          stroke={min==null?"var(--ink-3)":reliable(a)&&reliable(b)?"var(--accent)":"var(--state-degraded)"} strokeWidth="2" vectorEffect="non-scaling-stroke"/> : null;
      })}
      {Object.keys(JOINTS).map(Number).map(i => {
        const p=frame.landmarks[i]; return p ? <circle key={i} cx={p[0]} cy={p[1]} r={Math.max(frame.width,frame.height)*(joint === i ? .012 : .007)}
          fill={joint===i?"var(--ink-1)":min==null?"var(--ink-3)":reliable(i)?"var(--accent)":"var(--state-degraded)"} onClick={()=>select(i)}><title>{JOINTS[i]} {number(p[2]*100,0)}%</title></circle> : null;
      })}
    </svg>
    <label>Inspect joint <select value={joint} onChange={e=>select(Number(e.target.value))}>
      {Object.entries(JOINTS).map(([i,name])=><option key={i} value={i}>{name}</option>)}
    </select></label>
    <p className="mono">X {number(selected?.[0])} · Y {number(selected?.[1])} px · confidence {number(selected ? selected[2]*100:null,1)}%</p>
    <small>No video recorded. {min==null?"Confidence threshold unavailable in this recording.":"Amber = below recorded confidence threshold."}</small>
  </section>;
}
