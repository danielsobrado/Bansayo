/** Validate raw simulator windows before accepting a soak report. */
export const SOAK_RIGS = {
  'sim-multi-camera': {devices:16,cameras:['SIM-CAM1','SIM-CAM2','SIM-CAM3','SIM-CAM4']},
  'sim-six-trackers': {devices:6,cameras:[]},
};
const finite = n => typeof n === 'number' && Number.isFinite(n);
const positive = n => finite(n) && n>0;
export function evaluateSoak(report) {
  const rig = Object.hasOwn(SOAK_RIGS,report?.rig) ? SOAK_RIGS[report.rig] : null;
  const limits = report?.limits;
  const samples = report?.samples;
  if(report?.format!=='bansayo-engine-soak-v1'||report.origin!=='simulated'||!rig||
    !positive(limits?.max_growth_mib)||!positive(limits?.min_fps)||!positive(limits?.min_camera_fps)||
    !finite(report.seconds)||report.seconds<30||!Array.isArray(samples)||samples.length<2) return ['Invalid simulator report metadata'];
  const issues=[];
  let last=0;
  for(const s of samples){
    if(!positive(s?.elapsed_s)||s.elapsed_s<=last||!positive(s.resident_bytes)||!finite(s.frame_fps)||
       s.frame_fps<limits.min_fps||!Array.isArray(s.devices)||s.devices.length!==rig.devices||
       new Set(s.devices.map(d=>d?.id)).size!==rig.devices||!s.camera_fps||
       Object.keys(s.camera_fps).length!==rig.cameras.length||
       rig.cameras.some(id=>!finite(s.camera_fps[id])||s.camera_fps[id]<limits.min_camera_fps)){
      issues.push('Invalid or underperforming sampling window');
    }
    last=s?.elapsed_s;
  }
  if(!finite(last)||last<report.seconds)issues.push('Requested duration not covered');
  const first=samples[0]?.resident_bytes;
  if(samples.some(s=>finite(s?.resident_bytes)&&s.resident_bytes-first>limits.max_growth_mib*1024**2))issues.push('Peak RSS growth exceeds configured gate');
  return [...new Set(issues)];
}
