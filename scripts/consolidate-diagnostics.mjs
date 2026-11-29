/** Combine explicitly selected simulator evidence without certifying physical tracking. */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export function consolidate(entries) {
  const required = ['sim-multi-camera','sim-six-trackers'];
  const rows = entries.map(({file,report})=>({
    file, rig:report?.rig??null, revision:report?.revision??null,
    passed:report?.format==='bansayo-engine-soak-v1'&&report.origin==='simulated'&&report.passed===true&&
      Number.isFinite(report.summary?.rss_growth_bytes)&&report.limits?.max_growth_mib>0&&
      report.summary.rss_growth_bytes<=report.limits.max_growth_mib*1024**2&&report.summary.min_sample_fps>0&&
      (report.rig!=='sim-multi-camera'||report.summary.camera_ids?.length===4),
    summary:report?.summary??null, failures:report?.failures??[],
  }));
  const revisions = new Set(rows.map(r=>r.revision).filter(Boolean));
  return {format:'bansayo-diagnostics-summary-v1',origin:'simulated',
    passed:rows.length===required.length&&required.every(r=>rows.filter(x=>x.rig===r&&x.passed).length===1)&&
      revisions.size<=1&&rows.every(r=>r.revision===rows[0]?.revision),
    rows, physical_acceptance:'not_run'};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output,...files]=process.argv.slice(2);
  if (!output||!files.length) throw new Error('Usage: node scripts/consolidate-diagnostics.mjs OUTPUT INPUT...');
  const entries=await Promise.all(files.map(async file=>{
    try { return {file,report:JSON.parse(await readFile(file,'utf8'))}; }
    catch(error) { return {file,report:{failures:[String(error)]}}; }
  }));
  const result=consolidate(entries);
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  if (!result.passed) process.exitCode=1;
}
