import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateHost,evaluateMosaico,parseGpu} from './live-resource-evidence.mjs';
const limits={max_rss_growth_mib:128,max_gpu_growth_mib:256,max_gpu_temperature_c:85};
function host(){
  return {format:'bansayo-live-resources-v1',origin:'live',commit:'a'.repeat(40),seconds:60,
    expected_devices:{CAM1:20},limits,failures:[],
    samples:Array.from({length:13},(_,i)=>({elapsed_s:i*5,epoch:'epoch',engine:{t_us:i*5_000_000,resident_bytes:50*1024**2,cpu_percent_one_core:30},
      gpu:{uuid:'GPU-test',used_mib:1000,total_mib:16000,utilization_pct:20,temperature_c:50},
      devices:[{id:'CAM1',origin:'live',rate_hz:30,received:i*150,dropped:0}]}))};
}
test('host gate rejects absent physical evidence, stale counters, duration gaps and transient peaks',()=>{
  assert.equal(evaluateHost(host()).passed,true);
  for(const edit of [
    r=>r.samples[2].devices[0].origin='simulated',
    r=>r.samples[2].engine.t_us=r.samples[1].engine.t_us,
    r=>r.samples[2].epoch='new',
    r=>r.samples[2].gpu.used_mib+=257,
    r=>r.samples[2].engine.resident_bytes+=129*1024**2,
    r=>r.samples[2].devices[0].rate_hz=0,
    r=>r.samples[2].devices[0].received=r.samples[1].devices[0].received,
    r=>r.samples[2].devices=null,
    r=>r.samples.pop(),
    r=>r.failures.push('GPU unavailable')
  ]){const r=host();edit(r);assert.equal(evaluateHost(r).passed,false);}
});
test('GPU parser rejects unavailable counters',()=>{
  assert.equal(parseGpu('GPU-a, 1024, 16384, 20, 60').used_mib,1024);
  assert.throws(()=>parseGpu('GPU-a, N/A, 16384, 20, 60'));
  assert.throws(()=>parseGpu('GPU-a, 1024, 16384, 20, 60\nGPU-b, 0, 16000, 0, 30'));
});
test('Mosaico gate rejects reboots, stack pressure and incomplete captures',()=>{
  const limits={seconds:60,min_heap_bytes:1000,min_largest_block_bytes:500,min_stack_bytes:500,max_heap_loss_bytes:1000};
  const line=(i,stack=1000)=>'I (100) bansayo: resource uptime_us='+i*1_000_000+' heap_free_bytes=5000 heap_min_bytes=4000 heap_largest_bytes=2000 task_stack_min_bytes='+stack;
  const lines=Array.from({length:61},(_,i)=>line(i));
  assert.equal(evaluateMosaico(lines.join('\n'),limits).passed,true);
  const reboot=[...lines];reboot[30]=line(0);
  assert.equal(evaluateMosaico(reboot.join('\n'),limits).passed,false);
  const low=[...lines];low[30]=line(30,100);
  assert.equal(evaluateMosaico(low.join('\n'),limits).passed,false);
  assert.equal(evaluateMosaico(lines.slice(0,30).join('\n'),limits).passed,false);
});
