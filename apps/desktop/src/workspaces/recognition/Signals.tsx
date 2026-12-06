import {segmentBreak, type Frame} from "./trace";
type Metric = "knee_angle_deg" | "ankle_lift" | "knee_drop";
const metrics: {key:Metric; title:string; unit:string; min:number; max:number; thresholds:string[]}[] = [
  {key:"knee_angle_deg",title:"Knee angle",unit:"°",min:0,max:180,thresholds:["chamber_angle_deg","extension_angle_deg","retraction_angle_deg"]},
  {key:"ankle_lift",title:"Ankle lift",unit:"torso units",min:-1,max:1,thresholds:["min_ankle_lift"]},
  {key:"knee_drop",title:"Knee drop",unit:"torso units",min:-1,max:2,thresholds:["stance_knee_drop","chamber_knee_drop"]},
];
export function Signals({frames,index,select}:{frames:Frame[];index:number;select:(i:number)=>void}) {
  const begin=Math.max(0,index-150), end=Math.min(frames.length,index+151);
  const visible=frames.slice(begin,end), current=frames[index];
  const x=(i:number)=>40+i*550/Math.max(1,visible.length-1);
  return <section className="recognition-panel"><h2>Signals · nearby frames</h2>
    {metrics.map(m=>{
      const values=visible.flatMap(f=>[f.trace?.left?.[m.key],f.trace?.right?.[m.key]]).filter((v):v is number=>typeof v==="number");
      const limits=m.thresholds.map(k=>current?.trace?.thresholds?.[k]).filter((v):v is number=>typeof v==="number");
      const lo=Math.min(m.min,...values,...limits), hi=Math.max(m.max,...values,...limits);
      const y=(v:number)=>85-(v-lo)*72/(hi-lo);
      const path=(side:"left"|"right")=>{
        let d="", open=false;
        visible.forEach((f,i)=>{
          const v=f.trace?.[side]?.[m.key], prev=visible[i-1];
          if(v==null){open=false;return;}
          d+=(open&&prev&&!segmentBreak(prev,f)?" L":" M")+x(i)+" "+y(v); open=true;
        });
        return d;
      };
      return <div key={m.key}><h3>{m.title} ({m.unit})</h3>
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-label={m.title} className="recognition-signal"
          onClick={e=>{const r=e.currentTarget.getBoundingClientRect(); const pos=(e.clientX-r.left)*600/r.width;select(begin+Math.max(0,Math.min(visible.length-1,Math.round((pos-40)/550*Math.max(1,visible.length-1)))));}}>
          <text x="2" y="14">{hi.toFixed(1)}</text><text x="2" y="85">{lo.toFixed(1)}</text>
          {m.thresholds.map(k=>{const v=current?.trace?.thresholds?.[k];return v==null?null:<g key={k}><line x1="40" x2="590" y1={y(v)} y2={y(v)} stroke="var(--ink-3)" strokeDasharray="3 4"/><title>{k}: {v}</title></g>;})}
          <path d={path("left")} fill="none" stroke="var(--accent)" strokeWidth="2"/>
          <path d={path("right")} fill="none" stroke="var(--state-degraded)" strokeWidth="2"/>
          <line x1={x(index-begin)} x2={x(index-begin)} y1="4" y2="90" stroke="var(--ink-1)"/>
        </svg></div>;
    })}
    <small>Left = accent · right = amber · dashed = recorded thresholds. Horizontal axis is frame index; gaps break lines.</small>
  </section>;
}
