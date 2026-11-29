import {test} from 'node:test';
import assert from 'node:assert/strict';
import {consolidate} from './consolidate-diagnostics.mjs';
import {SOAK_RIGS} from './soak-evidence.mjs';
const entry=rig=>({file:rig,report:{format:'bansayo-engine-soak-v1',origin:'simulated',revision:'fixture',rig,passed:true,failures:[],
  seconds:30,limits:{max_growth_mib:128,min_fps:45,min_camera_fps:20},
  samples:Array.from({length:6},(_,i)=>({elapsed_s:(i+1)*5,resident_bytes:32*1024**2,frame_fps:60,
    devices:Array.from({length:SOAK_RIGS[rig].devices},(_,j)=>({id:'device-'+j})),
    camera_fps:Object.fromEntries(SOAK_RIGS[rig].cameras.map(id=>[id,30]))})),
  summary:{rss_growth_bytes:0,min_sample_fps:60,camera_ids:SOAK_RIGS[rig].cameras}}});
test('requires both matching simulated rigs and never certifies hardware',()=>{
  const a=entry('sim-multi-camera'),b=entry('sim-six-trackers');
  assert.equal(consolidate([a,b]).passed,true);
  assert.equal(consolidate([a,b]).physical_acceptance,'not_run');
  assert.equal(consolidate([a]).passed,false);
  assert.equal(consolidate([a,a]).passed,false);
  b.report.revision='different';
  assert.equal(consolidate([a,b]).passed,false);
});
test('rejects missing, excessive growth and non-simulated evidence',()=>{
  const a=entry('sim-multi-camera'),b=entry('sim-six-trackers');
  assert.equal(consolidate([a,{file:'missing'}]).passed,false);
  b.report.samples[2].resident_bytes+=129*1024**2;
  assert.equal(consolidate([a,b]).passed,false);
  b.report.samples[2].resident_bytes-=129*1024**2;
  b.report.origin='live';
  assert.equal(consolidate([a,b]).passed,false);
});
test('does not accept an asserted pass with contradictory raw evidence',()=>{
  const a=entry('sim-multi-camera'),b=entry('sim-six-trackers');
  a.report.samples[3].camera_fps['SIM-CAM1']=0;
  assert.equal(consolidate([a,b]).passed,false);
  a.report.samples[3].camera_fps['SIM-CAM1']=30;
  a.report.failures=['failed shutdown'];
  assert.equal(consolidate([a,b]).passed,false);
});
