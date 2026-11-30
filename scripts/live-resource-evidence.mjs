/** Validate sampled live resource evidence without certifying tracking accuracy. */
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const positive=n=>finite(n)&&n>0;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const revision=s=>typeof s==='string'&&/^[0-9a-f]{40}$/i.test(s);
const nonempty=s=>typeof s==='string'&&s.trim().length>0;
export const SAMPLE_PERIOD_MS=5000;
export function parseGpu(text){
  const rows=text.trim().split(/\r?\n/);
  if(rows.length!==1)throw new Error('Expected one selected NVIDIA GPU');
  const [uuid,...values]=rows[0].split(',').map(s=>s.trim());
  const [used_mib,total_mib,utilization_pct,temperature_c]=values.map(Number);
  if(!nonempty(uuid)||values.length!==4||!values.every(s=>s.length>0)||!count(used_mib)||
    !positive(total_mib)||used_mib>total_mib||!finite(utilization_pct)||utilization_pct<0||
    utilization_pct>100||!finite(temperature_c)||temperature_c<0||temperature_c>150)
    throw new Error('Invalid or unavailable NVIDIA resource counters');
  return {uuid,used_mib,total_mib,utilization_pct,temperature_c};
}
export function evaluateHost(report){
  const issues=[],samples=Array.isArray(report?.samples)?report.samples:[],limits=report?.limits??{};
  const expected=report?.expected_devices??{};
  if(report?.format!=='bansayo-live-resources-v1'||report.origin!=='live'||!revision(report.commit)||
    !positive(report.seconds)||report.seconds<60||!positive(limits.max_rss_growth_mib)||
    !positive(limits.max_gpu_growth_mib)||!positive(limits.max_gpu_temperature_c)||
    !expected||typeof expected!=='object'||Array.isArray(expected)||!Object.keys(expected).length||
    Object.entries(expected).some(([id,rate])=>!nonempty(id)||!positive(rate)))
    issues.push('Invalid capture metadata or acceptance limits');
  if(!Array.isArray(report?.failures)||report.failures.length)issues.push('Capture reported failures');
  if(samples.length<2)issues.push('Insufficient samples');
  let previous=-Infinity,previousTime=-1,epoch=null,gpu=null;
  const counters=new Map(),rss=[],vram=[],temps=[];
  for(const s of samples){
    if(!finite(s?.elapsed_s)||s.elapsed_s<0||s.elapsed_s<=previous||
       (previous!==-Infinity&&s.elapsed_s-previous>10))issues.push('Missing or invalid sampling window');
    previous=s?.elapsed_s;
    const p=s?.engine,g=s?.gpu;
    if(!nonempty(s?.epoch)||!count(p?.t_us)||p.t_us<=previousTime||!positive(p?.resident_bytes)||
       !finite(p?.cpu_percent_one_core)||p.cpu_percent_one_core<0)issues.push('Engine resources unavailable or stale');
    if(epoch!==null&&epoch!==s?.epoch)issues.push('Engine restarted during capture');
    epoch=s?.epoch??null;previousTime=p?.t_us;
    if(positive(p?.resident_bytes))rss.push(p.resident_bytes);
    if(!nonempty(g?.uuid)||!count(g?.used_mib)||!positive(g?.total_mib)||g.used_mib>g.total_mib||
       !finite(g?.utilization_pct)||g.utilization_pct<0||g.utilization_pct>100||
       !finite(g?.temperature_c)||g.temperature_c<0||g.temperature_c>150)issues.push('GPU counters unavailable');
    if(gpu!==null&&gpu!==g?.uuid)issues.push('GPU changed during capture');
    gpu=g?.uuid??null;
    if(count(g?.used_mib))vram.push(g.used_mib);
    if(finite(g?.temperature_c))temps.push(g.temperature_c);
    for(const [id,minRate] of Object.entries(expected)){
      const d=Array.isArray(s?.devices)?s.devices.find(d=>d?.id===id):null;
      if(d?.origin!=='live'||!finite(d.rate_hz)||d.rate_hz<minRate||
         !count(d.received)||!count(d.dropped))issues.push('Missing or underperforming live device: '+id);
      else {
        const prior=counters.get(id);
        if(prior&&(d.received<=prior.received||d.dropped<prior.dropped))issues.push('Stalled or reset device counters: '+id);
        counters.set(id,{received:d.received,dropped:d.dropped});
      }
    }
  }
  if(!finite(previous)||previous<report?.seconds||samples[0]?.elapsed_s>10)issues.push('Requested duration not covered');
  const maximum=values=>values.reduce((a,b)=>Math.max(a,b),-Infinity);
  const growth=values=>values.length?maximum(values)-values[0]:null;
  const rssGrowth=growth(rss),gpuGrowth=growth(vram),peakTemp=temps.length?maximum(temps):null;
  if(rssGrowth!==null&&rssGrowth>limits.max_rss_growth_mib*1024**2)issues.push('Engine RSS growth exceeds limit');
  if(gpuGrowth!==null&&gpuGrowth>limits.max_gpu_growth_mib)issues.push('Adapter VRAM growth exceeds limit');
  if(peakTemp!==null&&peakTemp>limits.max_gpu_temperature_c)issues.push('GPU temperature exceeds limit');
  return {passed:issues.length===0,issues:[...new Set(issues)],rss_peak_growth_bytes:rssGrowth,gpu_peak_growth_mib:gpuGrowth,gpu_peak_temperature_c:peakTemp,
    scope:'Engine process RSS/CPU and whole NVIDIA adapter metrics; not per-process VRAM, OpenXR compositor timing or physical accuracy.'};
}

export function evaluateMosaico(text,limits){
  const issues=[],samples=[];
  const pattern=/resource uptime_us=(\d+) heap_free_bytes=(\d+) heap_min_bytes=(\d+) heap_largest_bytes=(\d+) task_stack_min_bytes=(\d+)/;
  for(const line of text.split(/\r?\n/)){
    if(!line.includes('resource uptime_us='))continue;
    const m=line.match(pattern);
    if(!m){issues.push('Malformed resource sample');continue;}
    const [uptime_us,heap_free_bytes,heap_min_bytes,heap_largest_bytes,task_stack_min_bytes]=m.slice(1).map(Number);
    if(![uptime_us,heap_free_bytes,heap_min_bytes,heap_largest_bytes,task_stack_min_bytes].every(count)||
       heap_min_bytes>heap_free_bytes||heap_largest_bytes>heap_free_bytes){
      issues.push('Invalid firmware resource counters');continue;
    }
    samples.push({uptime_us,heap_free_bytes,heap_min_bytes,heap_largest_bytes,task_stack_min_bytes});
  }
  if(!positive(limits?.seconds)||limits.seconds<60||!positive(limits?.min_heap_bytes)||
     !positive(limits?.min_largest_block_bytes)||!positive(limits?.min_stack_bytes)||
     !positive(limits?.max_heap_loss_bytes))issues.push('Invalid acceptance limits');
  if(samples.length<2)issues.push('Insufficient firmware samples');
  for(let i=1;i<samples.length;i++){
    const dt=samples[i].uptime_us-samples[i-1].uptime_us;
    if(dt<=0||dt>10_000_000)issues.push('Reboot or missing serial samples');
  }
  const duration=samples.length?(samples.at(-1).uptime_us-samples[0].uptime_us)/1e6:0;
  const min=key=>samples.length?samples.reduce((value,s)=>Math.min(value,s[key]),Infinity):null;
  const heap=min('heap_min_bytes'),largest=min('heap_largest_bytes'),stack=min('task_stack_min_bytes');
  const loss=samples.length?samples[0].heap_free_bytes-min('heap_free_bytes'):null;
  if(duration<limits?.seconds)issues.push('Requested duration not covered');
  if(heap!==null&&heap<limits?.min_heap_bytes)issues.push('Minimum heap below limit');
  if(largest!==null&&largest<limits?.min_largest_block_bytes)issues.push('Largest free block below limit');
  if(stack!==null&&stack<limits?.min_stack_bytes)issues.push('Task stack below limit');
  if(loss!==null&&loss>limits?.max_heap_loss_bytes)issues.push('Peak heap loss exceeds limit');
  return {passed:issues.length===0,issues:[...new Set(issues)],duration_s:duration,sample_count:samples.length,
    minimum_heap_bytes:heap,minimum_largest_block_bytes:largest,minimum_stack_bytes:stack,peak_heap_loss_bytes:loss,
    scope:'Supplied ESP-Mosaico serial evidence only; does not validate sensor accuracy, firmware identity or task timing.'};
}
