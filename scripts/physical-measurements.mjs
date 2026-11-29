/** Evaluate independent physical reference pairs; never generate or infer measurements. */
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const MIN_SAMPLES=20;
const GROUPS=['position_mm','angle_deg','motion_to_photon_ms'];
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const positive=n=>finite(n)&&n>0;
const nonempty=s=>typeof s==='string'&&s.trim().length>0;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(finite);
const angle=v=>finite(v)&&v>=0&&v<=180;
function errorFor(kind,s){
  const {reference:r,observed:o}=s??{};
  if(kind==='position_mm') return vector(r)&&vector(o)?Math.hypot(...r.map((v,i)=>o[i]-v)):null;
  if(kind==='angle_deg') return angle(r)&&angle(o)?Math.abs(o-r):null;
  return finite(r)&&finite(o)&&r>=0&&o>=r?o-r:null;
}
function distribution(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  const percentile=p=>sorted[Math.ceil(p*sorted.length)-1];
  const mid=Math.floor(sorted.length/2),max=sorted.at(-1);
  const median=sorted.length%2?sorted[mid]:sorted[mid-1]+(sorted[mid]-sorted[mid-1])/2;
  const rmse=max===0?0:max*Math.sqrt(Math.min(1,values.reduce((sum,v)=>sum+(v/max)**2,0)/values.length));
  return {median,p95:percentile(.95),max,rmse};
}
function evaluateGroup(kind,group){
  const problems=[];
  const samples=Array.isArray(group?.samples)?group.samples:[];
  const limits=group??{};
  if(!nonempty(limits.reference_id)||!finite(limits.reference_uncertainty)||limits.reference_uncertainty<0||
      !Number.isSafeInteger(limits.min_samples)||limits.min_samples<MIN_SAMPLES||
      !positive(limits.max_p95)||!positive(limits.max_error)||limits.max_p95>limits.max_error)problems.push('Invalid reference metadata or acceptance limits');
  if(samples.length<(limits.min_samples??MIN_SAMPLES))problems.push('Insufficient attempted samples');
  const ids=new Set(),values=[];
  let invalid=0;
  for(const sample of samples){
    if(!nonempty(sample?.id)||ids.has(sample.id.trim())){invalid++;continue;}
    ids.add(sample.id.trim());
    const value=errorFor(kind,sample);
    if(value===null||!finite(value)){invalid++;continue;}
    values.push(value);
  }
  if(invalid)problems.push('Missing, duplicate or invalid measurements');
  const stats=distribution(values);
  const uncertainty=limits.reference_uncertainty;
  const upperP95=stats&&finite(uncertainty)?stats.p95+uncertainty:null;
  const upperMax=stats&&finite(uncertainty)?stats.max+uncertainty:null;
  const passed=problems.length===0&&stats!==null&&upperP95<=limits.max_p95&&upperMax<=limits.max_error;
  return {kind,attempted:samples.length,valid:values.length,invalid,reference_id:limits.reference_id??null,
    limits:{min_samples:limits.min_samples??null,max_p95:limits.max_p95??null,max_error:limits.max_error??null,reference_uncertainty:uncertainty??null},
    stats,upper_p95:upperP95,upper_max:upperMax,problems,passed};
}
export function evaluatePhysical(input){
  const metadataValid=input?.format==='bansayo-physical-measurements-v1'&&input.origin==='live'&&
    typeof input.commit==='string'&&/^[0-9a-f]{40}$/i.test(input.commit)&&
    nonempty(input.hardware)&&nonempty(input.reference_method);
  const groups=GROUPS.map(kind=>evaluateGroup(kind,input?.groups?.[kind]));
  return {format:'bansayo-physical-evaluation-v1',commit:input?.commit??null,
    hardware:input?.hardware??null,reference_method:input?.reference_method??null,
    metadata_valid:metadataValid,passed:metadataValid&&groups.every(g=>g.passed),groups,
    scope:'Evaluation of supplied measurements only; independent evidence provenance requires human review.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,output]=process.argv.slice(2);
  if(!input||!output)throw new Error('Usage: node scripts/physical-measurements.mjs INPUT OUTPUT');
  const result=evaluatePhysical(JSON.parse(await readFile(input,'utf8')));
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  if(!result.passed)process.exitCode=1;
}
