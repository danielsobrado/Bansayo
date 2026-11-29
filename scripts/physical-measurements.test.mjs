import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluatePhysical} from './physical-measurements.mjs';
const group=(r,o)=>({reference_id:'fixture',reference_uncertainty:1,min_samples:20,max_p95:5,max_error:10,
  samples:Array.from({length:20},(_,i)=>({id:String(i),reference:r,observed:o}))});
const fixture=()=>({format:'bansayo-physical-measurements-v1',origin:'live',commit:'a'.repeat(40),hardware:'test fixture',reference_method:'test fixture',
  groups:{position_mm:group([0,0,0],[3,0,0]),angle_deg:group(90,93),motion_to_photon_ms:group(10,13)}});
test('evaluates units, percentiles and uncertainty without claiming provenance',()=>{
  const report=evaluatePhysical(fixture());
  assert.equal(report.passed,true);
  for(const g of report.groups){assert.equal(g.stats.p95,3);assert.equal(g.upper_p95,4);}
});
test('rejects missing, duplicate, negative latency, insufficient and synthetic evidence',()=>{
  const a=fixture();a.groups.position_mm.samples[0].observed=null;
  assert.equal(evaluatePhysical(a).passed,false);
  const b=fixture();b.groups.angle_deg.samples[1].id='0';
  assert.equal(evaluatePhysical(b).passed,false);
  const c=fixture();c.groups.motion_to_photon_ms.samples[0].observed=9;
  assert.equal(evaluatePhysical(c).passed,false);
  const d=fixture();d.groups.position_mm.samples.pop();
  assert.equal(evaluatePhysical(d).passed,false);
  const e=fixture();e.origin='simulated';
  assert.equal(evaluatePhysical(e).passed,false);
});
test('conservative reference uncertainty can fail an otherwise passing group',()=>{
  const a=fixture();a.groups.position_mm.reference_uncertainty=3;
  assert.equal(evaluatePhysical(a).passed,false);
});

test('uses the actual median and avoids overflow in RMS',()=>{
  const a=fixture();
  a.groups.angle_deg.samples.forEach((s,i)=>{s.observed=i<10?90:94;});
  assert.equal(evaluatePhysical(a).groups[1].stats.median,2);
  a.groups.position_mm.samples.forEach(s=>{s.observed=[1e200,0,0];});
  assert.equal(evaluatePhysical(a).groups[0].stats.rmse,1e200);
  a.groups.motion_to_photon_ms.samples[1].id=' 0 ';
  assert.equal(evaluatePhysical(a).groups[2].passed,false);
});
