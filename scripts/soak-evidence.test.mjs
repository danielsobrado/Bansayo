import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateSoak,SOAK_RIGS} from './soak-evidence.mjs';
export function fixture(rig='sim-multi-camera'){
  const spec=SOAK_RIGS[rig];
  return {format:'bansayo-engine-soak-v1',origin:'simulated',rig,revision:'fixture',passed:true,failures:[],
    seconds:30,limits:{max_growth_mib:128,min_fps:45,min_camera_fps:20},
    samples:Array.from({length:6},(_,i)=>({elapsed_s:(i+1)*5,resident_bytes:32*1024**2,frame_fps:60,
      devices:Array.from({length:spec.devices},(_,j)=>({id:'device-'+j})),
      camera_fps:Object.fromEntries(spec.cameras.map(id=>[id,30]))})),
    summary:{rss_growth_bytes:0,min_sample_fps:60,camera_ids:spec.cameras}};
}
test('rejects transient growth, truncated runs, stalled cameras and insufficient throughput',()=>{
  assert.deepEqual(evaluateSoak(fixture()),[]);
  for(const modify of [
    r=>{r.samples[2].resident_bytes+=129*1024**2;},
    r=>{r.samples.pop();},
    r=>{r.samples[3].camera_fps['SIM-CAM1']=0;},
    r=>{r.samples[3].frame_fps=1;},
    r=>{r.samples[3].devices.pop();},
  ]){
    const r=fixture();modify(r);assert.notEqual(evaluateSoak(r).length,0);
  }
});
