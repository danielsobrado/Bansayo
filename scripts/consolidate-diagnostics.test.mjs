import {test} from 'node:test';
import assert from 'node:assert/strict';
import {consolidate} from './consolidate-diagnostics.mjs';
const entry=rig=>({file:rig,report:{format:'bansayo-engine-soak-v1',origin:'simulated',revision:'fixture',rig,passed:true,limits:{max_growth_mib:128},summary:{rss_growth_bytes:1024,min_sample_fps:30,camera_ids:['a','b','c','d']}}});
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
  b.report.summary.rss_growth_bytes=129*1024**2;
  assert.equal(consolidate([a,b]).passed,false);
  b.report.summary.rss_growth_bytes=0;
  b.report.origin='live';
  assert.equal(consolidate([a,b]).passed,false);
});
