/** Local read-only collection from a running, explicitly configured physical rig. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,open} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {parseGpu,evaluateHost,SAMPLE_PERIOD_MS} from './live-resource-evidence.mjs';
const exec=promisify(execFile);
const [settingsPath,output]=process.argv.slice(2);
assert.ok(settingsPath&&output,'Usage: node scripts/capture-live-resources.mjs SETTINGS.json OUTPUT.json');
const settings=JSON.parse(await readFile(settingsPath,'utf8'));
const url=new URL(settings.engine_url??'http://127.0.0.1:7700/api/v1/');
assert.ok(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&!url.username&&!url.password&&!url.search&&!url.hash,'Use a local engine API');
url.pathname=url.pathname.replace(/\/?$/,'/');
assert.ok(Number.isSafeInteger(settings.seconds)&&settings.seconds>=60&&settings.seconds<=86400,'Duration must be 60–86400 seconds');
assert.ok(Number.isSafeInteger(settings.gpu_index)&&settings.gpu_index>=0,'Select a GPU index');
assert.ok(settings.expected_devices&&typeof settings.expected_devices==='object'&&!Array.isArray(settings.expected_devices)&&Object.keys(settings.expected_devices).length>0,'Declare expected device ids and minimum rates');
for(const rate of Object.values(settings.expected_devices))assert.ok(Number.isFinite(rate)&&rate>0,'Invalid device rate');
for(const key of ['max_rss_growth_mib','max_gpu_growth_mib','max_gpu_temperature_c'])
  assert.ok(Number.isFinite(settings.limits?.[key])&&settings.limits[key]>0,'Missing limit '+key);
const commit=(await exec('git',['rev-parse','HEAD'],{timeout:5000})).stdout.trim();
const report={format:'bansayo-live-resources-v1',origin:'live',commit,started_utc:new Date().toISOString(),
  seconds:settings.seconds,expected_devices:settings.expected_devices,limits:settings.limits,
  gpu_index:settings.gpu_index,samples:[],failures:[],build_provenance:'Local checkout revision; verify separately that the running binaries were built from this revision.'};
async function api(path){
  const response=await fetch(new URL(path,url),{signal:AbortSignal.timeout(3000)});
  const body=await response.json();
  if(!response.ok||body.ok!==true)throw new Error(path+' failed: '+response.status);
  return body.data;
}
async function gpu(){
  const {stdout}=await exec('nvidia-smi',['-i',String(settings.gpu_index),
    '--query-gpu=uuid,memory.used,memory.total,utilization.gpu,temperature.gpu','--format=csv,noheader,nounits'],{timeout:3000});
  return parseGpu(stdout);
}
const file=await open(output,'wx');
let interrupted=false;
const interrupt=()=>{interrupted=true;};
process.on('SIGINT',interrupt);
process.on('SIGTERM',interrupt);
const start=performance.now();
try{
  do{
    if(interrupted)throw new Error('Capture interrupted by operator');
    const [state,resources,g]=await Promise.all([api('state'),api('inspection/performance'),gpu()]);
    assert.ok(resources.enabled,'Enable diagnostics.resources in the local config');
    const latest=resources.samples.at(-1);
    assert.ok(latest,'Wait for resource sampling before starting collection');
    report.samples.push({elapsed_s:(performance.now()-start)/1000,epoch:resources.epoch,
      engine:latest,gpu:g,stages:resources.stages,
      devices:state.devices.map(d=>({id:d.descriptor.id,origin:d.descriptor.origin,kind:d.descriptor.kind,
        state:d.state,rate_hz:d.stream.measured_rate_hz,received:d.stream.received,dropped:d.stream.dropped}))});
    if(interrupted)throw new Error('Capture interrupted by operator');
    if(report.samples.at(-1).elapsed_s>=settings.seconds)break;
    await delay(SAMPLE_PERIOD_MS);
  }while(true);
}catch(error){
  report.failures.push(String(error.message??error));
}finally{
  report.finished_utc=new Date().toISOString();
  report.evaluation=evaluateHost(report);
  process.off('SIGINT',interrupt);
  process.off('SIGTERM',interrupt);
  try{await file.writeFile(JSON.stringify(report,null,2)+'\n');await file.sync();}
  finally{await file.close();}
  console.log(JSON.stringify({output,...report.evaluation},null,2));
  if(!report.evaluation.passed)process.exitCode=1;
}
