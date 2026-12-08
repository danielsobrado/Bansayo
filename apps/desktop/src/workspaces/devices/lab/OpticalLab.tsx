import {useState} from "react";
import {useSampled,useSystemState} from "../../../engine/hooks";
import {freshLandmarks,landmarks3dStore,STALE_FRAME_MS} from "../../../engine/stores";
import {landmarkRays,rayContext} from "../../../engine/viewRays";
import {OpticalViewport,type Ray} from "./OpticalViewport";
export function OpticalLab({live}:{live:boolean}) {
  const state=useSystemState(s=>s);
  const frame=useSampled(4,()=>{const now=performance.now();return live&&now-landmarks3dStore.receivedAt<=STALE_FRAME_MS?{landmarks:landmarks3dStore.landmarks,images:freshLandmarks(now)}:null;});
  const [selected,setSelected]=useState(0);
  const data=live?frame?.landmarks:null;
  const index=data&&selected<data.points.length?selected:0;
  const point=data?.points[index];
  const ctx=rayContext(state??null,data??null);
  const cameras=ctx.cameras;
  const {rays:views,exact}=data&&frame?landmarkRays(data,index,frame.images,ctx):{rays:[],exact:false};
  const rays:Ray[]=views.map(v=>({origin:v.origin,end:v.nearest,point:v.landmark,status:v.status}));
  const rows=views.map(v=>({id:v.id,skew:v.skewMs,error:v.errorPx,status:v.status}));
  return <section className="lab-card"><header><h3>Triangulation / reprojection laboratory</h3><small className="subtle">Live calibrated geometry</small></header>
    {!data?<p>Waiting for fresh triangulated landmarks.</p>:<>
      <label>Landmark <select value={index} onChange={e=>setSelected(Number(e.target.value))}>{data.points.map((_,i)=><option key={i} value={i}>Landmark {i}</option>)}</select></label>
      <OpticalViewport cameras={cameras} point={point?.m} rays={rays}/>
      {!cameras.length&&<p className="subtle">No matching active calibration profiles for this reconstruction.</p>}
      {point?<><p className="mono">Solver RMS {point.reprojection_error_px.toFixed(2)} px · {point.views} views · σ {point.sigma_m==null?"—":(point.sigma_m*1000).toFixed(1)+" mm"}</p><table className="studio-stats"><thead><tr><th>Camera</th><th>Preview skew</th><th>{exact?"Solver residual":"Preview residual"}</th><th>Solver status</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.id}</td><td>{row.skew===null?"—":row.skew.toFixed(1)+" ms"}</td><td>{row.error===null?"Not projectable":row.error.toFixed(2)+" px"}</td><td>{row.status}</td></tr>)}</tbody></table></>:<p>Selected landmark unavailable.</p>}
    </>}
    <p className="subtle">{exact?"Exact aligned solver inputs and final-point reprojection, including rejected views. Camera frustums show matching currently available profiles; rays use the original solver geometry.":"Legacy reconstruction: rays use compatible 2D previews within 40 ms, not exact solver inputs."} Ray-to-point segments show geometric disagreement, not ground truth.</p>
  </section>;
}
